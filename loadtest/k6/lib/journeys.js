// The mix of people on a normal day. Weights add up to 100.
import exec from "k6/execution";
import { admin } from "./accounts.js";
import * as s from "./steps.js";

// Opens the site, scrolls the openings, maybe a post's links from Instagram
function visitor() {
  s.countVisit();
  s.openFeedAndNews();
  s.pause(2, 5); // reading; search and filters run in the browser and send nothing
  if (Math.random() < 0.4) s.openPostLinks();
  s.pause(1, 3);
}
// Logs in, browses, comes back to the list
function student() {
  const token = s.logIn();
  if (!token) return s.pause(1, 2);
  s.openFeedAndNews();
  s.pause(2, 5);
  if (Math.random() < 0.3) s.openPostLinks();
  s.openFeed();
  s.pause(1, 3);
}
// Fills in the sign-up form
function newcomer() {
  s.countVisit();
  s.openFeed();
  s.pause(2, 4);
  if (Math.random() < 0.5) s.signUp();
  else s.googleLogIn();
  s.openFeedAndNews();
  s.pause(1, 3);
}
// Checks the lists and posts a job
function manager() {
  const token = s.logIn(admin());
  if (!token) return s.pause(1, 2);
  s.listJobs(token);
  s.listQuizzes(token);
  s.listUsers(token);
  s.pause(2, 4);
  s.manageJob(token);
  s.pause(1, 3);
}

const MIX = [[60, visitor], [28, student], [10, newcomer], [2, manager]];
export function someone() {
  let n = ((exec.vu.idInTest * 37) % 100) + 1; // the same mix at every size
  for (const [weight, journey] of MIX) if ((n -= weight) <= 0) return journey();
}
export const USED = [
  "post_views", "get_feed", "get_news", "get_post_links", "post_auth_login", "post_auth_register", "post_auth_google",
  "get_jobs", "get_quizzes", "get_auth_users", "post_jobs", "put_jobs_id", "delete_jobs_id",
];
