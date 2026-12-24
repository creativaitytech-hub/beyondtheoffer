// Every endpoint that changes data, plus logging in. Staging only: setup() stops it anywhere else.
import exec from "k6/execution";
import { endpoints, optionsFor } from "./lib/client.js";
import { requireStaging } from "./lib/guard.js";
import * as s from "./lib/steps.js";
export { handleSummary } from "./lib/client.js";

export const options = optionsFor(Object.keys(endpoints).filter((id) => endpoints[id].category === "write").concat("get_news"));
export const setup = () => requireStaging();

export default function () {
  const n = exec.vu.idInTest % 10;
  if (n < 3) s.logIn();
  else if (n < 5) s.signUp();
  else if (n === 5) s.googleLogIn();
  else if (n === 6) s.countVisit();
  else if (n === 7) s.manageJob();
  else if (n === 8) Math.random() < 0.8 ? s.manageQuiz() : s.hideNews();
  else Math.random() < 0.5 ? s.editSheet() : s.instagramComment();
  s.pause(0.5, 1.5);
}
