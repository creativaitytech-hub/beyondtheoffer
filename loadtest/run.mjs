// Runs the load tests against a fresh staging server and writes a report.
//   node loadtest/run.mjs                      everything, about 25 minutes
//   node loadtest/run.mjs --quick              short check of the framework, about 2 minutes
//   node loadtest/run.mjs --suites journeys,spike --levels 100,500 --hold 60 --profiles free
//   node loadtest/run.mjs --soak-users 200 --soak-minutes 30
//   node loadtest/run.mjs --probe-live https://beyondtheoffer.vercel.app
//        also times 5 single, spaced-out page visits to the live site for the network section (not a load test)
// Only after Vercel has authorized a load test in writing (see README.md), read-only, no staging server:
//   node loadtest/run.mjs --live https://... --vercel-authorized --levels 500
import { fork, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import https from "node:https";
import { fileURLToPath } from "node:url";
import { discover } from "./discover.mjs";
import { writeReport } from "./report.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(HERE, "config.json"), "utf8"));
const flag = (n) => process.argv.includes(`--${n}`);
const value = (n, fallback) => (flag(n) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : fallback);
const quick = flag("quick");
const levels = value("levels", quick ? "10,50" : config.levels.join(",")).split(",").map(Number);
const hold = Number(value("hold", quick ? 5 : config.holdSeconds));
const soak = { users: Number(value("soak-users", quick ? 20 : 100)), seconds: Math.round(Number(value("soak-minutes", quick ? 0.25 : 5)) * 60) };
const PORT = 4100;
const BASE = `http://127.0.0.1:${PORT}`;
if (levels.some((n) => !(n > 0)) || !(hold > 0)) throw new Error("--levels and --hold need numbers above 0");

const k6 = ["k6", "C:\\Program Files\\k6\\k6.exe"].find((bin) => spawnSync(bin, ["version"]).status === 0);
if (!k6) throw new Error("k6 isn't installed: winget install --id GrafanaLabs.k6 -e");

// Which suites run under which profile (staging/server.mjs explains the profiles)
const PLAN = {
  code: ["public-read", "auth-read", "write", "journeys"],
  free: ["journeys", "spike", "soak"],
};
const wantedSuites = value("suites")?.split(",");
const wantedProfiles = value("profiles", "code,free").split(",");

const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
const outDir = path.join(HERE, "results", stamp);
fs.mkdirSync(outDir, { recursive: true });
const endpoints = discover();
fs.writeFileSync(path.join(HERE, "endpoints.json"), JSON.stringify(endpoints, null, 2) + "\n");

const control = async (name) => (await fetch(`${BASE}/__staging/${name}`)).json();

function startStaging(profile) {
  return new Promise((resolve, reject) => {
    const child = fork(path.join(HERE, "staging/server.mjs"), ["--profile", profile, "--port", String(PORT)], {
      execArgv: ["--expose-gc"],
      // A Vercel function on the free plan has one CPU, so passwords are hashed one at a time
      env: { ...process.env, UV_THREADPOOL_SIZE: profile === "free" ? "1" : "4" },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    let log = "";
    const onData = (d) => {
      log += d;
      if (log.includes("staging ready")) resolve(child);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => reject(new Error(`Staging stopped (${code}): ${log.slice(-800)}`)));
  });
}
const stopStaging = (child) =>
  new Promise((resolve) => {
    child.removeAllListeners("exit");
    child.on("exit", resolve);
    child.send("stop");
  });

function runK6(script, env, outFile) {
  return new Promise((resolve, reject) => {
    const args = ["run", "--quiet", "--no-color", ...Object.entries({ ...env, OUT: outFile }).flatMap(([k, v]) => ["-e", `${k}=${v}`]), path.join(HERE, "k6", `${script}.js`)];
    const child = spawn(k6, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
    child.on("exit", (code) => {
      // 99: a pass mark was missed. That's a result, not a broken test.
      if ((code === 0 || code === 99) && fs.existsSync(outFile)) resolve(JSON.parse(fs.readFileSync(outFile, "utf8")));
      else reject(new Error(`k6 failed (${code}): ${err}`));
    });
  });
}

const runs = [];
async function record(profile, suite, users, script, env, base = BASE) {
  process.stdout.write(`${profile.padEnd(5)} ${suite.padEnd(12)} ${String(users).padStart(4)} users … `);
  if (base === BASE) await control("reset");
  const memory = [];
  const sampler = suite === "soak" ? setInterval(() => control("stats").then((s) => memory.push(s.memoryMB)).catch(() => {}), 10_000) : null;
  const result = await runK6(script, { BASE_URL: base, VUS: users, ...env }, path.join(outDir, `${profile}-${suite}-${users}.json`)).finally(() => clearInterval(sampler));
  const run = { profile, suite, users, hold: env.HOLD, ...result, server: base === BASE ? await control("stats") : null, memory };
  runs.push(run);
  const failed = result.metrics.ep_failed;
  console.log(`${result.metrics.http_reqs.count} requests, ${(100 * (failed?.rate || 0)).toFixed(1)}% failed, p95 ${Math.round(result.metrics.ep_ms?.["p(95)"] || 0)} ms`);
}

// One normal visit at a time, a second apart, like a person refreshing. Measures distance, not capacity.
async function probe(url) {
  const once = () =>
    new Promise((resolve, reject) => {
      const t = { start: performance.now() };
      const req = https.get(`${url}/api/feed`, { agent: false, headers: { "User-Agent": "network-probe" } }, (res) => {
        t.first = performance.now();
        res.resume().on("end", () => resolve({ status: res.statusCode, cache: res.headers["x-vercel-cache"], dns: t.dns - t.start, connect: t.tcp - t.dns, tls: t.tls - t.tcp, wait: t.first - t.tls, download: performance.now() - t.first }));
      });
      req.on("socket", (s) => s.on("lookup", () => (t.dns = performance.now())).on("connect", () => (t.tcp = performance.now())).on("secureConnect", () => (t.tls = performance.now())));
      req.on("error", reject);
    });
  const samples = [];
  for (let i = 0; i < 5; i++) {
    samples.push(await once());
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { url, samples };
}

let staging;
let network = null;
try {
  if (flag("live")) {
    if (!flag("vercel-authorized")) throw new Error("Vercel forbids load testing without its authorization. Ask first (README.md), then add --vercel-authorized.");
    const live = value("live").replace(/\/$/, "");
    for (const n of levels) await record("live", "public-read", n, "public-read", { HOLD: `${hold}s`, VERCEL_AUTHORIZED: "yes" }, live);
  } else {
    for (const profile of wantedProfiles) {
      const suites = PLAN[profile].filter((s) => !wantedSuites || wantedSuites.includes(s));
      if (!suites.length) continue;
      staging = await startStaging(profile);
      for (const suite of suites) {
        if (suite === "spike") await record(profile, suite, Math.max(...levels), "spike", {});
        else if (suite === "soak") await record(profile, suite, soak.users, "journeys", { HOLD: `${soak.seconds}s` });
        else for (const n of levels) await record(profile, suite, n, suite, { HOLD: `${hold}s` });
      }
      await stopStaging(staging);
      staging = null;
    }
  }
  if (flag("probe-live")) network = await probe(value("probe-live").replace(/\/$/, "")).catch((err) => ({ error: err.message }));
} finally {
  if (staging) await stopStaging(staging);
}

const machine = `${os.cpus()[0].model.trim()}, ${os.cpus().length} threads, ${Math.round(os.totalmem() / 2 ** 30)} GB, Node ${process.version}`;
const data = { date: new Date().toISOString(), machine, config, endpoints, runs, network };
fs.writeFileSync(path.join(outDir, "data.json"), JSON.stringify(data));
const files = writeReport(data, outDir);
console.log(`\nReport: ${files.join("\n        ")}`);
