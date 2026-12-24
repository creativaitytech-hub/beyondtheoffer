// A job notification goes out: 10 people become VUS (500) within 5 seconds, then it calms down.
import { optionsFor } from "./lib/client.js";
import { requireStaging } from "./lib/guard.js";
import { someone, USED } from "./lib/journeys.js";
export { handleSummary } from "./lib/client.js";

const peak = Number(__ENV.VUS || 500);
export const options = optionsFor(USED, {
  before: { executor: "constant-vus", vus: 10, duration: "15s", gracefulStop: "15s" },
  spike: { executor: "ramping-vus", startTime: "15s", startVUs: 0, stages: [{ duration: "5s", target: peak }, { duration: "30s", target: peak }], gracefulRampDown: "0s", gracefulStop: "0s" },
  after: { executor: "constant-vus", startTime: "55s", vus: 10, duration: "20s", gracefulStop: "15s" },
});
for (const phase of ["before", "spike", "after"]) {
  options.thresholds[`ep_ms{scenario:${phase}}`] = ["max>=0"];
  options.thresholds[`ep_failed{scenario:${phase}}`] = ["rate>=0"];
}
export const setup = () => requireStaging();
export default someone;
