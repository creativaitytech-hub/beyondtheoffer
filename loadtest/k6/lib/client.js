// One way to call any endpoint: tags it, checks the answer and records where the time went.
import http from "k6/http";
import { check } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";
import { BASE_URL } from "./guard.js";

const config = JSON.parse(open("../../config.json"));
export const endpoints = Object.fromEntries(JSON.parse(open("../../endpoints.json")).map((e) => [e.id, e]));

// Per endpoint. "outside" is what the server didn't spend: waiting for a busy server, plus the network
const took = { all: new Trend("ep_ms", true) };
for (const part of ["app", "db", "ext", "hash", "outside"]) took[part] = new Trend(`ep_${part}_ms`, true);
const failed = new Rate("ep_failed");
const badAnswer = new Counter("ep_bad_answer");
const slowerThanVercel = new Counter("ep_over_max_duration");
const status = new Counter("ep_status");

const AGENTS = [
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36",
  "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/129.0 Mobile Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
];
const agent = AGENTS[(typeof __VU === "number" ? __VU : 0) % AGENTS.length]; // two phones for every laptop

const fill = (id, { params = {}, query = "" } = {}) => {
  const e = endpoints[id];
  if (!e) throw new Error(`Unknown endpoint "${id}": run node loadtest/discover.mjs`);
  return BASE_URL + e.path.replace(/:(\w+)/g, (_, k) => params[k]) + query;
};

function request(id, { body, token, headers = {}, ...rest } = {}) {
  const e = endpoints[id];
  return {
    method: e.method,
    url: fill(id, rest),
    body: body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body),
    params: {
      tags: { endpoint: id, name: id },
      timeout: "30s",
      headers: Object.assign({ "User-Agent": agent }, body === undefined ? {} : { "Content-Type": "application/json" }, token ? { Authorization: `Bearer ${token}` } : {}, headers),
    },
  };
}

const timing = (res) => Object.fromEntries([...String(res.headers["Server-Timing"] || "").matchAll(/(\w+);dur=([\d.]+)/g)].map((m) => [m[1], Number(m[2])]));

// expect: status the endpoint should answer with; valid: does the body look right?
function record(id, res, { expect = 200, valid = () => true } = {}) {
  const tags = { endpoint: id };
  let goodBody = false;
  if (res.status === expect) {
    try {
      goodBody = Boolean(valid(res));
    } catch (_) {
      goodBody = false;
    }
  }
  const ok = check(res, { "status and body are right": () => goodBody }, tags);
  failed.add(!ok, tags);
  if (res.status === expect && !goodBody) badAnswer.add(1, tags);
  status.add(1, { endpoint: id, code: String(res.status || res.error_code) });
  took.all.add(res.timings.duration, tags);
  if (res.timings.duration > endpoints[id].maxDurationSeconds * 1000) slowerThanVercel.add(1, tags);
  const t = timing(res);
  if (t.total !== undefined) {
    for (const part of ["app", "db", "ext", "hash"]) took[part].add(t[part], tags);
    took.outside.add(Math.max(0, res.timings.duration - t.total), tags);
  }
  return ok;
}

export function call(id, options = {}) {
  const r = request(id, options);
  const res = http.request(r.method, r.url, r.body, r.params);
  record(id, res, options);
  return res;
}

// Several requests at the same moment, as a browser does
export function together(...calls) {
  const responses = http.batch(calls.map(([id, options]) => request(id, options)));
  calls.forEach(([id, options], i) => record(id, responses[i], options));
  return responses;
}

export const sloFor = (id) => {
  const e = endpoints[id];
  const { p95ms } = config.slo;
  if (e.access === "signed") return p95ms.background; // Instagram calls it; nobody is waiting on a page
  return e.external.length ? p95ms.external : e.password ? p95ms.password : p95ms.default;
};

// k6 options: `ids` are the endpoints the script uses. Each gets its own pass mark, which also makes
// k6 report every number per endpoint.
export function optionsFor(ids, scenarios) {
  const thresholds = {};
  for (const id of ids) {
    thresholds[`ep_ms{endpoint:${id}}`] = [`p(95)<${sloFor(id)}`];
    thresholds[`ep_failed{endpoint:${id}}`] = [`rate<${config.slo.maxErrorRate}`];
    for (const part of ["app", "db", "ext", "hash", "outside"]) thresholds[`ep_${part}_ms{endpoint:${id}}`] = ["max>=0"];
    for (const c of ["ep_bad_answer", "ep_over_max_duration"]) thresholds[`${c}{endpoint:${id}}`] = ["count>=0"];
  }
  const vus = Number(__ENV.VUS || 10);
  const hold = __ENV.HOLD || "20s";
  return {
    scenarios: scenarios || { users: { executor: "ramping-vus", startVUs: 0, stages: [{ duration: "5s", target: vus }, { duration: hold, target: vus }], gracefulRampDown: "0s", gracefulStop: "30s" } },
    thresholds,
    summaryTrendStats: ["avg", "med", "p(95)", "p(99)", "max", "count"],
    discardResponseBodies: false,
  };
}

// Writes the numbers for the report; prints nothing sensitive because k6 never sees more than tags
export function handleSummary(data) {
  const metrics = {};
  for (const [name, m] of Object.entries(data.metrics)) if (/^(ep_|http_reqs|http_req_failed|iterations|vus_max|checks)/.test(name)) metrics[name] = m.values;
  const out = { metrics, seconds: data.state.testRunDurationMs / 1000 };
  return __ENV.OUT ? { [__ENV.OUT]: JSON.stringify(out) } : { stdout: JSON.stringify(out, null, 1) + "\n" };
}
