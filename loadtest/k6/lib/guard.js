// Decides what may be tested. Anything that isn't the staging server is refused, so a wrong address
// can't send load or test data to production.
import http from "k6/http";
import exec from "k6/execution";

export const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:4100").replace(/\/$/, "");
// Reading the live site is possible only with public-read.js, and only after Vercel has agreed in
// writing: their fair-use rules forbid load testing without authorization (see README.md)
export const LIVE = __ENV.VERCEL_AUTHORIZED === "yes";

export function requireStaging({ liveAllowed = false } = {}) {
  if (liveAllowed && LIVE) return;
  const res = http.get(`${BASE_URL}/__staging/ping`, { tags: { endpoint: "setup" } });
  let ok = false;
  try {
    ok = res.status === 200 && res.json("staging") === true && res.json("database") === "loadtest";
  } catch (_) {
    // not JSON: some other server
  }
  if (!ok) exec.test.abort(`${BASE_URL} is not the staging server. Start it with: node loadtest/run.mjs`);
}
