// The staging copy the load tests run against: the real API code, a throwaway in-memory MongoDB and
// stand-ins for Google, Instagram and GitHub. It listens on this computer only and never reads a .env
// file, so it can't reach production data. Started by run.mjs; on its own:
//   node loadtest/staging/server.mjs [--profile code|free] [--port 4100]
//
// Profiles:
//   code  only the code's own speed: no CDN, no quotas
//   free  adds the free-plan limits from config.json: Atlas M0 operations per second, Google Sheets
//         quotas, one CPU thread for password hashing, and Vercel's CDN in front
//
// Every answer carries a Server-Timing header that splits its time into db, ext (external APIs),
// hash (passwords) and app (everything else), which is how the report tells the layers apart.

import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MongoMemoryServer } from "mongodb-memory-server";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "../..");
const RUNTIME = path.join(HERE, "../.runtime");
const arg = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const profile = arg("profile", "code");
const port = Number(arg("port", 4100));
const free = profile === "free";
const config = JSON.parse(fs.readFileSync(path.join(HERE, "../config.json"), "utf8"));
const secret = (bytes = 24) => crypto.randomBytes(bytes).toString("hex");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(RUNTIME, { recursive: true });
process.chdir(RUNTIME); // backend/server.js loads .env from the current folder: there is none here

// ── Environment: made up for this run ───────────────────────────────
const mongo = await MongoMemoryServer.create({ instance: { dbName: "loadtest" } });
const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const igSecret = secret();
const verifyToken = secret();
for (const k of Object.keys(process.env)) if (/^(IG_|GOOGLE_|GH_|ANTHROPIC_|MONGO|JWT_|CRON_|SHEET_)/.test(k)) delete process.env[k];
Object.assign(process.env, {
  MONGO_URI: mongo.getUri("loadtest"),
  JWT_SECRET: secret(),
  SHEET_ID: "staging-sheet",
  GOOGLE_SA_JSON_B64: Buffer.from(JSON.stringify({ client_email: "staging@example.com", token_uri: "https://oauth2.googleapis.com/token", private_key: privateKey })).toString("base64"),
  IG_USER_ID: "1000",
  IG_ACCESS_TOKEN: "staging",
  IG_APP_SECRET: igSecret,
  IG_WEBHOOK_VERIFY_TOKEN: verifyToken,
  GH_DISPATCH_TOKEN: "staging",
  GH_REPO: "staging/staging",
  TIMEZONE: "Asia/Kolkata",
});

// ── Time per layer, per request ─────────────────────────────────────
const als = new AsyncLocalStorage();
const LAYERS = ["db", "ext", "hash"];
const newClock = () => ({ start: performance.now(), layers: Object.fromEntries([...LAYERS, "any"].map((l) => [l, { active: 0, since: 0, ms: 0 }])) });
// Parallel calls count once: a layer's time is how long at least one of its calls was running
const enter = (l) => l.active++ === 0 && (l.since = performance.now());
const leave = (l) => --l.active === 0 && (l.ms += performance.now() - l.since);
async function timed(layer, work) {
  const layers = als.getStore()?.layers;
  if (!layers) return work();
  enter(layers[layer]);
  enter(layers.any);
  try {
    return await work();
  } finally {
    leave(layers[layer]);
    leave(layers.any);
  }
}

let stats;
const resetStats = () => {
  stats = { since: performance.now(), cpu: process.cpuUsage(), requests: 0, cdnHits: 0, dbOps: 0, dbOpsBySecond: {}, dbThrottled: 0, external: {}, sheets429: 0, poolWaitMs: 0, poolWaitMaxMs: 0 };
};
resetStats();

// ── Database: count, time and (free) throttle operations ────────────
const backend = createRequire(path.join(ROOT, "backend/package.json"));
const mongoose = backend("mongoose");
let tokens = config.limits.atlasFreeOpsPerSecond;
let refilled = performance.now();
let line = Promise.resolve();
// Atlas M0 queues operations above its limit instead of failing them
function atlasLimit() {
  line = line.then(async () => {
    const rate = config.limits.atlasFreeOpsPerSecond;
    for (;;) {
      const now = performance.now();
      tokens = Math.min(rate, tokens + ((now - refilled) / 1000) * rate);
      refilled = now;
      if (tokens >= 1) return void tokens--;
      stats.dbThrottled++;
      await wait(Math.ceil(((1 - tokens) / rate) * 1000));
    }
  });
  return line;
}
function patchDb(proto, methods) {
  for (const name of methods) {
    const original = proto[name];
    if (typeof original !== "function") throw new Error(`MongoDB driver changed: no ${name}`);
    proto[name] = function (...args) {
      if (!als.getStore()) return original.apply(this, args);
      stats.dbOps++;
      const second = Math.floor(Date.now() / 1000);
      stats.dbOpsBySecond[second] = (stats.dbOpsBySecond[second] || 0) + 1;
      return timed("db", async () => {
        if (free) await atlasLimit();
        return original.apply(this, args);
      });
    };
  }
}
patchDb(mongoose.mongo.Collection.prototype, ["findOne", "insertOne", "insertMany", "updateOne", "deleteOne", "findOneAndUpdate", "findOneAndDelete", "countDocuments"]);
patchDb(Object.getPrototypeOf(mongoose.mongo.FindCursor.prototype), ["toArray"]);

const bcrypt = backend("bcrypt");
for (const name of ["genSalt", "hash", "compare"]) {
  const original = bcrypt[name];
  bcrypt[name] = (...args) => timed("hash", () => original(...args));
}

// ── Stand-ins for the external APIs. Anything else is refused ───────
const sheets = {};
const quota = { reads: [], writes: [] };
function overQuota(kind, limit) {
  const now = Date.now();
  quota[kind] = quota[kind].filter((t) => now - t < 60_000);
  if (free && quota[kind].length >= limit) return true;
  quota[kind].push(now);
  return false;
}
const reply = (status, data) => (status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } }));

// After Google refuses a call, the code pauses before trying again. That pause is Google's doing, so it
// counts as external time until the request's next call.
function endRetryPause() {
  const clock = als.getStore();
  for (; clock?.refused; clock.refused--) {
    leave(clock.layers.ext);
    leave(clock.layers.any);
  }
}

async function standIn(url, method) {
  endRetryPause();
  const { hostname, pathname } = url;
  const route = decodeURIComponent(pathname);
  const slow = config.simulatedLatencyMs;
  const count = (name) => (stats.external[name] = (stats.external[name] || 0) + 1);
  if (hostname === "oauth2.googleapis.com") return wait(slow.google).then(() => reply(200, { access_token: "staging", expires_in: 3600 }));
  if (hostname === "www.googleapis.com") {
    count("Google sign-in");
    await wait(slow.google);
    const n = crypto.randomInt(1e9);
    return reply(200, { email: `google-${n}@example.com`, name: `Google ${n}` });
  }
  if (hostname === "sheets.googleapis.com") {
    count(method === "GET" ? "Google Sheets reads" : "Google Sheets writes");
    await wait(slow.sheets);
    if (method === "GET" ? overQuota("reads", config.limits.sheetsReadsPerMinute) : overQuota("writes", config.limits.sheetsWritesPerMinute)) {
      stats.sheets429++;
      const clock = als.getStore();
      if (clock) {
        clock.refused = (clock.refused || 0) + 1;
        enter(clock.layers.ext);
        enter(clock.layers.any);
      }
      return reply(429, { error: { message: "Quota exceeded" } });
    }
    if (route.endsWith("/values:batchGet")) return reply(200, { valueRanges: url.searchParams.getAll("ranges").map((r) => ({ values: sheets[r.match(/^'([^']+)'/)[1]] })) });
    const tab = route.match(/\/values\/'([^']+)'/)?.[1];
    if (method === "GET") return tab ? reply(200, { values: sheets[tab] || [[]] }) : reply(200, { sheets: Object.keys(sheets).map((title, i) => ({ properties: { sheetId: i, title } })) });
    return reply(200, route.includes(":append") ? { updates: { updatedRange: `'${tab}'!A2:J2` } } : {});
  }
  if (hostname === "graph.facebook.com" || hostname === "graph.instagram.com") {
    count("Instagram");
    await wait(slow.instagram);
    return reply(200, method === "GET" ? { id: "1", caption: "Staging post", permalink: "https://www.instagram.com/p/staging0/", data: [] } : { id: "1", message_id: "1", recipient_id: "2" });
  }
  if (hostname === "api.github.com") {
    count("GitHub");
    await wait(slow.github);
    return method === "POST" ? reply(204) : reply(200, { workflow_runs: [{ status: "completed", conclusion: "success", html_url: "", run_started_at: new Date().toISOString(), event: "staging" }] });
  }
  throw new Error(`Staging refuses calls to ${hostname}`);
}
globalThis.fetch = (input, init = {}) => timed("ext", () => standIn(new URL(input.url || input), init.method || "GET"));

// ── Data: made up, about the size of the real site ──────────────────
const tabOf = (headers, count, row) => [headers, ...Array.from({ length: count }, (_, i) => headers.map((h) => row(i)[h] ?? ""))];
const text = (n) => "Made-up staging text. ".repeat(Math.ceil(n / 22)).slice(0, n);
const postIds = Array.from({ length: 30 }, (_, i) => `CQ-20260101-${String(i + 1).padStart(2, "0")}`);
Object.assign(sheets, {
  Tech_Jobs: tabOf(["ID", "Role", "Company", "Apply_Link", "Apply_By", "Location", "Status", "Verified", "Notes"], 280, (i) => ({ ID: `TJ-${i}`, Role: `Engineer ${i}`, Company: `Company ${i}`, Apply_Link: "https://example.com", Apply_By: "2030-01-01", Location: "Pune", Status: "Active", Verified: "Official", Notes: text(300) })),
  Govt_Jobs: tabOf(["ID", "Post_Exam", "Organisation", "Official_Link", "Last_Date", "Status", "Verified", "Notes"], 180, (i) => ({ ID: `GJ-${i}`, Post_Exam: `Exam ${i}`, Organisation: `Board ${i}`, Official_Link: "https://example.com", Last_Date: "2030-01-01", Status: "Active", Verified: "Official", Notes: text(300) })),
  Hackathons_Quizzes: tabOf(["ID", "Name", "Organiser", "Link", "Register_By", "Status", "Verified"], 180, (i) => ({ ID: `HQ-${i}`, Name: `Event ${i}`, Organiser: `Host ${i}`, Link: "https://example.com", Register_By: "2030-01-01", Status: "Active", Verified: "Official" })),
  Tech_News: tabOf(["ID", "Headline", "Source", "Link", "Topic", "Date", "IG_Rejected"], 200, (i) => ({ IG_Rejected: "Y", ID: `TN-${i}`, Headline: `Story ${i}`, Source: "Example", Link: "https://example.com", Topic: "AI", Date: "2026-01-01" })),
  Content_Queue: tabOf(["ID", "Date", "Format", "Status", "Title", "Item_IDs", "IG_Post_Link", "Caption", "Preview_Link", "Publish_Confirmed", "WA_Channel_Link"], 30, (i) => ({ ID: postIds[i], Date: "2026-01-01", Format: "Carousel", Status: "Published", Title: `Post ${i}`, Item_IDs: `TJ-${i * 3}, TJ-${i * 3 + 1}, GJ-${i}`, IG_Post_Link: `https://www.instagram.com/p/staging${i}/`, Caption: text(600) })),
  Comments_Log: [["Time_IST", "Comment_ID", "Media_ID", "Username", "Text", "Action", "Reply_Text", "Status", "IG_Scoped_ID", "Post_ID"]],
});

const app = backend("./server.js");
await backend("./db")();
if (mongoose.connection.host !== "127.0.0.1" || mongoose.connection.name !== "loadtest") throw new Error("Not the throwaway database: stopping");
// How long operations waited for one of the 5 connections in backend/db.js
mongoose.connection.getClient().on("connectionCheckedOut", ({ durationMS = 0 }) => {
  stats.poolWaitMs += durationMS;
  stats.poolWaitMaxMs = Math.max(stats.poolWaitMaxMs, Math.round(durationMS));
});
const [User, Job, Quiz, News, Stat] = ["User", "Job", "Quiz", "News", "Stat"].map((m) => backend(`./models/${m}`));
const jwt = backend("jsonwebtoken");

const USERS = 500;
const password = secret(9);
const hashed = await bcrypt.hash(password, 10);
const accounts = Array.from({ length: USERS }, (_, i) => ({ name: `Load User ${i}`, email: `load-${i}@example.com`, role: "user" }));
accounts.push({ name: "Load Admin", email: "load-admin@example.com", role: "admin" });
let admin;
async function seed() {
  await Promise.all([User, Job, Quiz, News, Stat].map((M) => M.deleteMany({})));
  // insertMany skips the model's hashing step, so 500 accounts share one hash and seeding is instant
  const users = await User.insertMany(accounts.map((a, i) => ({ ...a, _id: String(i + 1).padStart(24, "0"), password: hashed })));
  admin = users.at(-1);
  const day = 86_400_000;
  await Job.insertMany(Array.from({ length: 250 }, (_, i) => ({ externalId: `J${i}`, title: `Graduate Engineer Trainee ${i}`, company: `Company ${i}`, location: "Bengaluru", description: text(700), link: "https://example.com", jobKind: i % 3 ? "tech" : "govt", batch: "2026", deadline: new Date(Date.now() + (i % 60) * day), isActive: i < 170, postedBy: admin._id, extra: { notes: text(300) } })));
  await Quiz.insertMany(Array.from({ length: 20 }, (_, i) => ({ externalId: `Q${i}`, title: `Hackathon ${i}`, description: text(300), link: "https://example.com", eventType: "hackathon", createdBy: admin._id })));
  // Fixed IDs: the API keeps the news list for a minute, so new IDs after a reset would look like errors
  await News.insertMany(Array.from({ length: 200 }, (_, i) => ({ _id: String(9000 + i).padStart(24, "0"), externalId: `N${i}`, date: new Date(Date.now() - i * day), headline: `Story ${i}`, summary: text(400), whyItMatters: text(200), topic: "AI" })));
}
await seed();

// Test logins for k6. Random on every start, git-ignored, and useless anywhere else.
const token = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: "1d" });
const accountsFile = path.join(RUNTIME, "accounts.json");
fs.writeFileSync(accountsFile, JSON.stringify({
  users: accounts.slice(0, USERS).map((a, i) => ({ email: a.email, password, token: token({ _id: String(i + 1).padStart(24, "0") }) })),
  admin: { email: admin.email, password, token: token(admin) },
  igSecret, verifyToken, postIds,
}), { mode: 0o600 });

const load = async (name) => (await import(pathToFileURL(path.join(ROOT, `frontend/api/${name}.js`)))).default;
const functions = Object.fromEntries(await Promise.all(["admin-sheet", "instagram-webhook", "post-links"].map(async (n) => [n, await load(n)])));

// ── The server ──────────────────────────────────────────────────────
const lag = monitorEventLoopDelay({ resolution: 10 });
lag.enable();
const cdn = new Map();
const json = (res, body) => res.setHeader("Content-Type", "application/json").end(JSON.stringify(body));

async function control(req, res) {
  if (req.url.endsWith("/ping")) return json(res, { staging: true, profile, database: mongoose.connection.name });
  if (req.url.endsWith("/reset")) {
    await seed();
    cdn.clear();
    quota.reads = [];
    quota.writes = [];
    tokens = config.limits.atlasFreeOpsPerSecond;
    globalThis.gc?.();
    lag.reset();
    resetStats();
    return json(res, { ok: true });
  }
  if (req.url.endsWith("/stats")) {
    const cpu = process.cpuUsage(stats.cpu);
    const seconds = (performance.now() - stats.since) / 1000;
    const { since, cpu: _cpu, dbOpsBySecond, ...rest } = stats;
    return json(res, {
      ...rest,
      seconds: Math.round(seconds),
      cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      cpuPercentOfOneCore: Math.round((cpu.user + cpu.system) / 1e4 / seconds),
      eventLoopLagP99Ms: Math.round(lag.percentile(99) / 1e6),
      dbOpsPeakPerSecond: Math.max(0, ...Object.values(dbOpsBySecond)),
      memoryMB: Math.round(process.memoryUsage().rss / 1e6),
    });
  }
  res.statusCode = 404;
  res.end();
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/__staging/")) return void control(req, res).catch((err) => res.writeHead(500).end(err.message));
  stats.requests++;

  const { url } = req; // Express changes req.url while it routes
  const cacheable = free && req.method === "GET" && !req.headers.authorization;
  const hit = cacheable && cdn.get(url);
  if (hit && hit.until > Date.now()) {
    stats.cdnHits++;
    return void res.writeHead(200, { "Content-Type": "application/json", "X-Staging-Cache": "HIT" }).end(hit.body);
  }

  const clock = newClock();
  const chunks = [];
  const { writeHead, end, write } = res;
  res.writeHead = function (...args) {
    als.run(clock, endRetryPause);
    const total = performance.now() - clock.start;
    const { layers } = clock;
    const parts = { total, app: Math.max(0, total - layers.any.ms), ...Object.fromEntries(LAYERS.map((l) => [l, layers[l].ms])) };
    res.setHeader("Server-Timing", Object.entries(parts).map(([k, v]) => `${k};dur=${v.toFixed(1)}`).join(", "));
    return writeHead.apply(this, args);
  };
  if (cacheable) {
    res.write = function (chunk, ...rest) {
      if (chunk) chunks.push(Buffer.from(chunk));
      return write.call(this, chunk, ...rest);
    };
    res.end = function (chunk, ...rest) {
      if (chunk && typeof chunk !== "function") chunks.push(Buffer.from(chunk));
      const age = String(res.getHeader("Cache-Control") || "").match(/s-maxage=(\d+)/)?.[1];
      if (age && res.statusCode === 200) cdn.set(url, { body: Buffer.concat(chunks), until: Date.now() + age * 1000 });
      return end.call(this, chunk, ...rest);
    };
  }
  const handler = functions[url.match(/^\/api\/([\w-]+)/)?.[1]] || app;
  als.run(clock, () => handler(req, res));
});
server.keepAliveTimeout = 65_000;
server.listen({ port, host: "127.0.0.1", backlog: 2048 }, () => console.log(`staging ready on http://127.0.0.1:${port} (profile ${profile})`));

const stop = async () => {
  fs.rmSync(accountsFile, { force: true });
  await mongoose.disconnect().catch(() => {});
  await mongo.stop().catch(() => {});
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
process.on("message", (m) => m === "stop" && stop());
