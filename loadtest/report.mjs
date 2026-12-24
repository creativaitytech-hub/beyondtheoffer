// Turns the results into report.md and report.html.
//   node loadtest/report.mjs loadtest/results/<run>     writes them again from data.json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LAYER = {
  app: "Application code",
  hash: "Application code (password hashing)",
  outside: "Application code (requests queueing for the one busy server)",
  db: "Database",
  ext: "External API (including pauses after a refusal)",
};
const PROFILE = { code: "code speed only", free: "free-plan limits, one server copy", live: "live site" };
const ms = (n) => (n === undefined ? "–" : n >= 10_000 ? `${(n / 1000).toFixed(0)} s` : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);
const pc = (rate) => `${(100 * rate).toFixed(rate > 0 && rate < 0.1 ? 1 : 0)}%`;

export function analyse({ runs, endpoints, config }) {
  const slo = (e) => (e.access === "signed" ? config.slo.p95ms.background : e.external.length ? config.slo.p95ms.external : e.password ? config.slo.p95ms.password : config.slo.p95ms.default);
  return runs.map((run) => {
    const m = run.metrics;
    const rows = endpoints
      .map((e) => {
        const get = (name) => m[`${name}{endpoint:${e.id}}`];
        const t = get("ep_ms");
        if (!t?.count) return null;
        const parts = Object.fromEntries(Object.keys(LAYER).map((p) => [p, get(`ep_${p}_ms`)?.count ? get(`ep_${p}_ms`).avg : 0]));
        const failed = get("ep_failed").rate;
        const mark = slo(e);
        // How far past (above 1) or below the pass mark, on speed or errors, whichever is worse
        const strain = Math.max(t["p(95)"] / mark, failed / config.slo.maxErrorRate);
        return { e, name: `${e.method} ${e.path}`, count: t.count, typical: t.med, p95: t["p(95)"], p99: t["p(99)"], max: t.max, failed, bad: get("ep_bad_answer")?.count || 0, overDuration: get("ep_over_max_duration")?.count || 0, parts, slowest: Object.entries(parts).sort((a, b) => b[1] - a[1])[0][0], mark, strain, pass: strain < 1 && failed < config.slo.maxErrorRate };
      })
      .filter(Boolean)
      .sort((a, b) => b.strain - a.strain);
    return { ...run, rows, pass: rows.length > 0 && rows.every((r) => r.pass) };
  });
}

export function writeReport(data, dir) {
  const { config, endpoints, network } = data;
  const { limits } = config;
  const runs = analyse(data);
  const out = [];
  const h = (level, text) => out.push({ h: level, text });
  const p = (text) => out.push({ p: text });
  const list = (...items) => out.push({ list: items.filter(Boolean) });
  const table = (head, rows) => rows.length && out.push({ head, rows: rows.map((r) => r.map(String)) });
  const of = (profile, suite) => runs.filter((r) => r.profile === profile && r.suite === suite).sort((a, b) => a.users - b.users);
  const isLive = runs.some((r) => r.profile === "live");

  h(1, "Beyond The Offer: API load test report");
  p(`${data.date.slice(0, 16).replace("T", " ")} UTC. Machine: ${data.machine}.`);
  p(isLive ? "Ran against the live site, reading only." : "Ran against a staging copy on this computer: the real API code, a throwaway database, and stand-ins for Google, Instagram and GitHub. Nothing touched production.");

  // ── Verdict ──
  h(2, "Result");
  const stepped = [...new Set(runs.filter((r) => !["spike", "soak"].includes(r.suite)).map((r) => `${r.profile}|${r.suite}`))];
  const sizes = [...new Set(runs.filter((r) => !["spike", "soak"].includes(r.suite)).map((r) => r.users))].sort((a, b) => a - b);
  table(["Test", ...sizes.map((n) => `${n} users`)], stepped.map((key) => {
    const [profile, suite] = key.split("|");
    return [`${suite} (${PROFILE[profile]})`, ...sizes.map((n) => {
      const r = of(profile, suite).find((x) => x.users === n);
      return r ? `${r.pass ? "PASS" : "FAIL"}, p95 ${ms(r.metrics.ep_ms["p(95)"])}, ${pc(r.metrics.ep_failed.rate)} failed` : "–";
    })];
  }));
  p(`Pass means that for every endpoint fewer than ${pc(config.slo.maxErrorRate)} of requests failed and 95% finished within ${ms(config.slo.p95ms.default)} (${ms(config.slo.p95ms.password)} when a password is hashed, ${ms(config.slo.p95ms.external)} when Google or GitHub is called, ${ms(config.slo.p95ms.background)} for the Instagram webhook, which nobody waits on).`);
  const best = (list) => {
    let top = 0;
    for (const r of list) {
      if (!r.pass) break; // a pass above a failed size doesn't count
      top = r.users;
    }
    return top;
  };
  const mainKey = ["live|public-read", "free|journeys", "code|journeys"].find((k) => stepped.includes(k));
  if (mainKey) {
    const [profile, suite] = mainKey.split("|");
    const top = best(of(profile, suite));
    const where = isLive ? "on the live site, for public reading only" : `in staging, with ${PROFILE[profile]}`;
    p(top ? `Highest size demonstrated for ${isLive ? "public reads" : "realistic journeys"}: ${top} users at once, ${where}.` : `No size passed for ${isLive ? "public reads" : "realistic journeys"} ${where}.`);
    p(top >= 500 ? `500 users are demonstrated ${where}.${isLive ? "" : " This does not prove the live site handles 500: Vercel, Atlas and the network weren't part of the test."}` : "500 users are NOT demonstrated by these results.");
  }

  // ── First bottleneck ──
  h(2, "What slows down first");
  const strained = stepped.map((key) => {
    const [profile, suite] = key.split("|");
    const list = of(profile, suite);
    const first = list.find((r) => !r.pass);
    const r = first || list.at(-1);
    return { profile, suite, first, r, row: r.rows[0] };
  });
  table(["Test", "First endpoint to miss its mark", "At", "p95 (mark)", "Failed", "Where the time went"], strained.map(({ profile, suite, first, r, row }) => [
    `${suite} (${PROFILE[profile]})`,
    first ? row.name : `none; closest: ${row.name}`,
    `${r.users} users`,
    `${ms(row.p95)} (${ms(row.mark)})`,
    pc(row.failed),
    LAYER[row.slowest],
  ]));
  const earliest = strained.filter((s) => s.first).sort((a, b) => a.r.users - b.r.users || b.row.strain - a.row.strain)[0];
  p(earliest ? `First bottleneck overall: ${earliest.row.name} at ${earliest.r.users} users (${earliest.suite}, ${PROFILE[earliest.profile]}). Main cause: ${LAYER[earliest.row.slowest].toLowerCase()}.` : "No endpoint missed its mark at any size tested.");

  // ── The five layers ──
  h(2, "Bottlenecks by layer");
  const biggest = (test) => runs.filter((r) => r.server && test(r)).sort((a, b) => b.users - a.users);
  const layerRows = (layers, list, floor) => list.flatMap((r) => r.rows.map((row) => ({ r, row, time: layers.reduce((n, l) => n + row.parts[l], 0) }))).filter((x) => x.time >= floor).sort((a, b) => b.time - a.time).filter((x, i, all) => all.findIndex((y) => y.row.name === x.row.name) === i).slice(0, 6);
  const topSize = Math.max(...runs.map((r) => r.users));
  const code = biggest((r) => r.profile === "code" && r.users === topSize);
  const freeRuns = runs.filter((r) => r.profile === "free");

  h(3, "1. Application code");
  if (code.length) {
    p(`Measured at ${topSize} users with a fast local database and no quotas, so what's left is the code itself. Average time per request:`);
    table(["Endpoint", "Own work", "Password hashing", "Queueing for the busy server"], layerRows(["app", "hash", "outside"], code, 5).map(({ row }) => [row.name, ms(row.parts.app), ms(row.parts.hash), ms(row.parts.outside)]));
    table(["Test", "CPU used (100% = one core)", "Event loop delay p99", "Memory"], code.map((r) => [r.suite, `${r.server.cpuPercentOfOneCore}%`, ms(r.server.eventLoopLagP99Ms), `${r.server.memoryMB} MB`]));
    p("One server process answered everything here. Vercel starts more copies under load, which shortens the queueing but not the work itself.");
  } else p("Not measured in this run (profile \"code\").");

  h(3, "2. Database");
  const dbList = [...code, ...freeRuns];
  if (dbList.length) {
    table(["Endpoint", "Average database time", "Test"], layerRows(["db"], dbList, 1).map(({ r, row }) => [row.name, ms(row.parts.db), `${r.suite}, ${r.users} users, ${PROFILE[r.profile]}`]));
    table(["Test", "Users", "Operations, busiest second", "Average / longest wait for a free connection", `Above the Atlas free limit of ${limits.atlasFreeOpsPerSecond}/s?`], runs.filter((r) => r.server && (r.profile === "free" || r.users === topSize)).map((r) => [`${r.suite} (${PROFILE[r.profile]})`, r.users, r.server.dbOpsPeakPerSecond, `${ms(r.server.poolWaitMs / Math.max(1, r.server.dbOps))} / ${ms(r.server.poolWaitMaxMs)}`, r.server.dbThrottled ? "yes: operations had to wait" : r.server.dbOpsPeakPerSecond <= limits.atlasFreeOpsPerSecond ? "no" : r.profile === "free" ? "yes, briefly: the simulation let a one-second burst through, the real one may not" : "yes, it would be"]));
    p(`Atlas's free tier (M0) allows ${limits.atlasFreeOpsPerSecond} operations per second and ${limits.atlasFreeConnections} connections, and slows operations down above that. The "free-plan limits" tests make them wait the same way. This applies only if your cluster is an M0. Database time includes waiting for one of the 5 connections each server copy may open. About ${limits.atlasFreeConnections / 5} copies would use them all. The local database has no network distance, so real queries take a few milliseconds longer.`);
  } else p("Not measured in this run.");

  h(3, "3. Vercel function limits");
  p("Calculated from the measurements, not observed: nothing here ran on Vercel.");
  const over = runs.flatMap((r) => r.rows.filter((x) => x.overDuration).map((x) => `${x.name}: ${x.overDuration} request(s) past its ${x.e.maxDurationSeconds} s limit (${r.suite}, ${r.users} users, ${PROFILE[r.profile]})`));
  const day = of("free", "soak")[0] || of("free", "journeys").at(-1);
  const items = [over.length ? `Would have been cut off by Vercel (maxDuration in frontend/vercel.json): ${over.join("; ")}.` : "No request ran longer than its maxDuration in frontend/vercel.json."];
  if (day?.server) {
    const visits = day.metrics.iterations.count;
    const cpu = day.server.cpuMs / visits;
    const calls = (day.server.requests - day.server.cdnHits) / visits;
    const busy = day.rows.reduce((n, r) => n + r.count * (r.parts.app + r.parts.db + r.parts.ext + r.parts.hash), 0) / visits;
    const cap = Math.min((limits.vercelActiveCpuHours * 3.6e6) / cpu, limits.vercelInvocations / calls, (limits.vercelMemoryGbHours * 3.6e6) / limits.vercelMemoryGb / busy);
    items.push(
      `An average visit used ${cpu.toFixed(0)} ms of CPU, ${calls.toFixed(1)} function calls and ${ms(busy)} of function time; the CDN answered ${pc(day.server.cdnHits / day.server.requests)} of requests (${day.suite}, ${day.users} users).`,
      `At that rate the free plan's monthly allowance (${limits.vercelActiveCpuHours} CPU hours, ${limits.vercelMemoryGbHours} GB-hours of memory, ${(limits.vercelInvocations / 1e6).toFixed(0)} million calls) covers very roughly ${(Math.floor(cap / 1000) * 1000).toLocaleString("en-IN")} visits. Vercel's CPU is not this computer's, so treat it as an order of magnitude.`,
    );
  }
  items.push("Not testable here: cold starts, how fast Vercel adds copies, and its firewall, which challenges many visitors behind one address.");
  list(...items);

  h(3, "4. External APIs");
  const extRows = layerRows(["ext"], [...code, ...freeRuns], 1);
  table(["Endpoint", "Average time waiting on them", "Calls", "Failed"], extRows.map(({ r, row }) => [row.name, ms(row.parts.ext), row.e.external.join(", "), `${pc(row.failed)} (${r.suite}, ${r.users} users, ${PROFILE[r.profile]})`]));
  const quota = freeRuns.filter((r) => r.server.sheets429);
  list(
    `Google Sheets allows ${limits.sheetsReadsPerMinute} reads and ${limits.sheetsWritesPerMinute} writes a minute for the one service account. ${freeRuns.length ? (quota.length ? `It refused calls in: ${quota.map((r) => `${r.suite} at ${r.users} users (${r.server.sheets429} refusals)`).join(", ")}.` : "That limit was not reached in the free-plan tests.") : "That limit wasn't simulated in this run."}`,
    `The stand-ins answer after a fixed delay (Sheets ${config.simulatedLatencyMs.sheets} ms, Instagram ${config.simulatedLatencyMs.instagram} ms, GitHub ${config.simulatedLatencyMs.github} ms, Google sign-in ${config.simulatedLatencyMs.google} ms; config.json). Those are estimates. Real ones vary, and Instagram's own limits aren't simulated.`,
  );

  h(3, "5. Network latency");
  if (network?.samples) {
    const mid = (k) => ms([...network.samples.map((s) => s[k])].sort((a, b) => a - b)[2]);
    p(`Five single visits to ${network.url}/api/feed, one second apart, from this computer (middle value). This measures distance, not capacity:`);
    table(["Name lookup", "Connect", "Secure handshake", "Wait for first byte", "Download", "Answered by"], [[mid("dns"), mid("connect"), mid("tls"), mid("wait"), mid("download"), network.samples.map((s) => `${s.status} ${s.cache || ""}`.trim()).join(", ")]]);
    p("Every visitor pays this before any server work counts, and more on mobile data.");
  } else p(`${network?.error ? `The probe failed: ${network.error}. ` : ""}Not measured. Staging runs on this computer, where the network costs nothing, so none of the times above include it.${network ? "" : " Add --probe-live to measure it."}`);

  // ── Spike and soak ──
  const spike = runs.find((r) => r.suite === "spike");
  if (spike) {
    h(2, `Spike: 10 to ${spike.users} users in 5 seconds`);
    const names = { before: "Before (10 users)", spike: `Spike (${spike.users} users)`, after: "After (10 users)" };
    table(["Phase", "Requests", "Typical", "p95", "Slowest", "Failed"], Object.entries(names).map(([k, name]) => {
      const t = spike.metrics[`ep_ms{scenario:${k}}`];
      return [name, t.count, ms(t.med), ms(t["p(95)"]), ms(t.max), pc(spike.metrics[`ep_failed{scenario:${k}}`].rate)];
    }));
    const [a, b] = ["before", "after"].map((k) => spike.metrics[`ep_ms{scenario:${k}}`]["p(95)"]);
    p(`${spike.pass ? "Every endpoint stayed within its mark." : `Missed the mark: ${spike.rows.filter((r) => !r.pass).map((r) => `${r.name} (p95 ${ms(r.p95)}, ${pc(r.failed)} failed, ${LAYER[r.slowest].toLowerCase()})`).join("; ")}.`} ${b <= Math.max(a * 2, a + 200) ? "It recovered afterwards." : "It had NOT recovered 20 seconds later."}`);
  }
  const soak = runs.find((r) => r.suite === "soak");
  if (soak) {
    h(2, `Sustained load: ${soak.users} users for ${Math.round(parseInt(soak.hold) / 6) / 10} minutes`);
    p(`${soak.metrics.http_reqs.count} requests, ${pc(soak.metrics.ep_failed.rate)} failed, p95 ${ms(soak.metrics.ep_ms["p(95)"])}. ${soak.pass ? "Every endpoint stayed within its mark." : `Missed the mark: ${soak.rows.filter((r) => !r.pass).map((r) => `${r.name} (p95 ${ms(r.p95)}, ${pc(r.failed)} failed, ${LAYER[r.slowest].toLowerCase()})`).join("; ")}.`}`);
    if (soak.memory.length > 5) p(`Server memory every 10 seconds, in MB: ${soak.memory.join(", ")}. A line that keeps climbing in a longer run would mean a leak.`);
  }

  // ── Details ──
  h(2, "Every endpoint at the largest size");
  for (const key of stepped) {
    const [profile, suite] = key.split("|");
    const r = of(profile, suite).at(-1);
    h(3, `${suite}, ${r.users} users, ${PROFILE[profile]}`);
    table(["Endpoint", "Requests", "Typical", "p95", "p99", "Slowest", "Failed", "Wrong answer", "Mark"], r.rows.map((x) => [x.name, x.count, ms(x.typical), ms(x.p95), ms(x.p99), ms(x.max), pc(x.failed), x.bad, x.pass ? "pass" : "MISS"]));
  }
  h(2, "Endpoints found in the code");
  const tested = new Set(runs.flatMap((r) => r.rows.map((x) => x.e.id)));
  table(["Endpoint", "Who may call it", "Type", "Script", "Tested in this run", "Code"], endpoints.map((e) => [`${e.method} ${e.path}`, e.access, e.writes ? "write" : "read-only", `${e.category}.js`, tested.has(e.id) ? "yes" : "NO", e.source]));

  h(2, "How to read this");
  list(
    "The test tool and the server shared one computer, so sizes near its limit look worse than they would on separate machines.",
    "Passing in staging is necessary, not sufficient. Only an authorized test on Vercel can show what the live site handles.",
    "The mix of people is an assumption (60% visitors, 28% log in, 10% sign up, 2% admins; k6/lib/journeys.js).",
  );

  const md = out.map((b) => (b.h ? `${"#".repeat(b.h)} ${b.text}` : b.p ? b.p : b.list ? b.list.map((x) => `- ${x}`).join("\n") : [b.head, b.head.map(() => "---"), ...b.rows].map((r) => `| ${r.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`).join("\n"))).join("\n\n");
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  const cell = (c) => `<td${/^(FAIL|MISS|NO$)/.test(c) ? ' class="bad"' : /^(PASS|pass)/.test(c) ? ' class="ok"' : ""}>${esc(c)}</td>`;
  const html = `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Load test report</title><style>body{font:15px/1.55 system-ui,sans-serif;color:#15162a;max-width:1080px;margin:40px auto;padding:0 20px}h2{margin-top:44px;border-top:1px solid #e6e6f0;padding-top:24px}h3{margin-top:28px}.t{overflow-x:auto}table{border-collapse:collapse;width:100%;margin:12px 0;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:8px 12px 8px 0;border-bottom:1px solid #e6e6f0;vertical-align:top}th{color:#50526b;font-weight:600}.ok{color:#15803d}.bad{color:#b91c1c;font-weight:600}</style>${out.map((b) => (b.h ? `<h${b.h}>${esc(b.text)}</h${b.h}>` : b.p ? `<p>${esc(b.p)}</p>` : b.list ? `<ul>${b.list.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<div class="t"><table><tr>${b.head.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>${b.rows.map((r) => `<tr>${r.map(cell).join("")}</tr>`).join("")}</table></div>`)).join("\n")}</html>`;
  const files = [["report.md", md + "\n"], ["report.html", html]].map(([name, body]) => {
    fs.writeFileSync(path.join(dir, name), body);
    return path.join(dir, name);
  });
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.argv[2] || "");
  console.log(writeReport(JSON.parse(fs.readFileSync(path.join(dir, "data.json"), "utf8")), dir).join("\n"));
}
