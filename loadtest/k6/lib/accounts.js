// Test logins made by the staging server at start-up. Never typed into a script, never printed.
import exec from "k6/execution";
import { SharedArray } from "k6/data";

const file = "../../.runtime/accounts.json";
const users = new SharedArray("users", () => JSON.parse(open(file)).users);
const [rest] = new SharedArray("rest", () => {
  const { admin, igSecret, verifyToken, postIds } = JSON.parse(open(file));
  return [{ admin, igSecret, verifyToken, postIds }];
});

export const me = () => users[(exec.vu.idInTest - 1) % users.length]; // every virtual user has an account of its own
export const admin = () => rest.admin;
export const webhook = () => rest;
export const anyPost = () => rest.postIds[Math.floor(Math.random() * rest.postIds.length)];
export const unique = () => `${exec.vu.idInTest}-${exec.vu.iterationInInstance}-${Date.now()}`;
