// Load test with no dependencies. Each virtual user behaves like one visitor on a phone or a laptop:
// opens the site, downloads its files, then loads openings and news at the same moment. Filtering and
// search happen in the browser, so they add no requests.
//
//   node loadtest/loadtest.mjs http://localhost:4000                        50, 100, then 500 users
//   node loadtest/loadtest.mjs http://localhost:4000 --users 100 --forms    also signs up, logs in, submits a job
//
// Vercel's fair-use rules forbid load testing without their authorization, so anything but localhost needs
// --authorized: add it only once Vercel has agreed in writing. Against the live site it only reads. --forms writes data, so it's refused anywhere but localhost.
// To include logins on the live site, set LOAD_EMAIL and LOAD_PASSWORD to a test account of yours.

const base = (process.argv[2] || "").replace(/\/$/, "");
const flag = (name) => process.argv.includes(`--${name}`);
const value = (name) => process.argv[process.argv.indexOf(`--${name}`) + 1];
if (!/^https?:\/\//.test(base)) throw new Error("Usage: node loadtest/loadtest.mjs <url> [--users 100] [--forms]");
const forms = flag("forms");
if (new URL(base).hostname !== "localhost" && !flag("authorized")) throw new Error("Load testing a Vercel site needs Vercel's authorization first. Add --authorized once you have it.");
if (forms && new URL(base).hostname !== "localhost") throw new Error("--forms writes data: localhost only");

const stages = flag("users") ? [Number(value("users"))] : [50, 100, 500];
const AGENTS = {
  mobile: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36",
  desktop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
};
const { LOAD_EMAIL, LOAD_PASSWORD } = process.env;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (sorted, p) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0);

async function stage(users) {
  const log = [];
  const hit = async (name, path, agent, init = {}) => {
    const start = performance.now();
    const entry = { name, ok: false, status: "network error" };
    let body = "";
    try {
      const res = await fetch(base + path, {
        ...init,
        headers: { "User-Agent": agent, ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
        signal: AbortSignal.timeout(30_000),
      });
      body = await res.text();
      Object.assign(entry, { ok: res.ok, status: res.status, cache: res.headers.get("x-vercel-cache") });
    } catch (err) {
      entry.status = err.name === "TimeoutError" ? "timeout" : err.cause?.code || err.message;
    }
    entry.ms = performance.now() - start;
    log.push(entry);
    return entry.ok ? body : "";
  };
  const post = (name, path, agent, data, headers) => hit(name, path, agent, { method: "POST", body: JSON.stringify(data), headers });

  const visitor = async (i) => {
    const agent = i % 10 < 7 ? AGENTS.mobile : AGENTS.desktop; // 7 in 10 on a phone
    await wait(Math.random() * 1000); // a notification: everyone taps within a second
    const html = await hit("page", "/", agent);
    const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
    await Promise.all([...files.map((f) => hit("js + css", f, agent)), hit("openings", "/api/feed", agent), hit("news", "/api/news", agent)]);

    let account = LOAD_EMAIL && LOAD_PASSWORD ? { email: LOAD_EMAIL, password: LOAD_PASSWORD } : null;
    if (forms) {
      account = { name: `Load ${i}`, email: `load-${users}-${i}-${Date.now()}@example.com`, password: "load-test-pass" };
      await post("sign up", "/api/auth/register", agent, account);
    }
    if (!account) return;
    const session = await post("log in", "/api/auth/login", agent, account);
    if (!session) return;
    const auth = { Authorization: `Bearer ${JSON.parse(session).token}` };
    await hit("who am I", "/api/auth/me", agent, { headers: auth });
    if (forms && process.env.ADMIN_TOKEN) {
      const job = { title: `Load job ${i}`, company: "Example", location: "Pune", description: "Load test", link: "https://example.com" };
      await post("submit a job", "/api/jobs", agent, job, { Authorization: `Bearer ${process.env.ADMIN_TOKEN}` });
    }
  };

  const start = performance.now();
  await Promise.all(Array.from({ length: users }, (_, i) => visitor(i)));
  const seconds = (performance.now() - start) / 1000;

  const table = {};
  for (const name of [...new Set(log.map((l) => l.name))]) {
    const rows = log.filter((l) => l.name === name);
    const times = rows.map((l) => l.ms).sort((a, b) => a - b);
    const cached = rows.filter((l) => l.cache);
    table[name] = {
      requests: rows.length,
      failed: rows.filter((l) => !l.ok).length,
      "typical ms": pct(times, 0.5),
      "p95 ms": pct(times, 0.95),
      "slowest ms": pct(times, 1),
      ...(cached.length ? { "from CDN": `${Math.round((100 * cached.filter((l) => /HIT|STALE/.test(l.cache)).length) / cached.length)}%` } : {}),
    };
  }
  const failed = log.filter((l) => !l.ok);
  console.log(`\n${users} users at once: ${log.length} requests in ${seconds.toFixed(1)} s, ${failed.length} failed`);
  console.table(table);
  if (failed.length) console.log("Failures:", Object.fromEntries([...new Set(failed.map((l) => `${l.name} ${l.status}`))].map((k) => [k, failed.filter((l) => `${l.name} ${l.status}` === k).length])));
  return failed.length;
}

let failures = 0;
for (const [i, users] of stages.entries()) {
  if (i) await wait(3000);
  failures += await stage(users);
}
process.exitCode = failures ? 1 : 0;
