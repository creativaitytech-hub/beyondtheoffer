// Signed-in, read-only endpoints: 9 students for every admin.
import exec from "k6/execution";
import { admin } from "./lib/accounts.js";
import { endpoints, optionsFor } from "./lib/client.js";
import { requireStaging } from "./lib/guard.js";
import * as s from "./lib/steps.js";
export { handleSummary } from "./lib/client.js";

export const options = optionsFor(Object.keys(endpoints).filter((id) => endpoints[id].category === "auth-read"));
export const setup = () => requireStaging();

export default function () {
  if (exec.vu.idInTest % 10) {
    s.whoAmI();
    return s.pause(0.5, 1.5);
  }
  const { token } = admin();
  s.listJobs(token);
  s.listQuizzes(token);
  s.listUsers(token);
  s.pause(0.5, 1.5);
  s.openSheet(token, Math.random() < 0.3 ? "?view=board" : undefined);
  s.pause(0.5, 1.5);
}
