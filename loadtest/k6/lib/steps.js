// What people do on the site, built from the API calls the pages really make.
import crypto from "k6/crypto";
import { sleep } from "k6";
import { call, together } from "./client.js";
import { admin, anyPost, me, unique, webhook } from "./accounts.js";

export const pause = (min, max) => sleep(min + Math.random() * (max - min));
const list = (key) => (res) => Array.isArray(key ? res.json(key) : res.json());
const has = (key) => (res) => Boolean(res.json(key));
const FEED = ["get_feed", { valid: (r) => r.json("jobs").length > 0 && Array.isArray(r.json("events")) }];
const NEWS = ["get_news", { valid: (r) => r.json().length > 0 && Boolean(r.json("0.headline")) }];

// ── Public, read-only ──
export const openFeedAndNews = () => together(FEED, NEWS);
export const openFeed = () => call(...FEED);
export const openNews = () => call(...NEWS);
export const readViews = () => call("get_views", { valid: (r) => typeof r.json("views") === "number" });
export const openPostLinks = (id = anyPost()) => call("get_post_links", { query: `?id=${id}`, valid: (r) => (id === "latest" ? Array.isArray(r.json("items")) : r.json("items").length === 3) });
export const verifyWebhook = () => call("get_instagram_webhook", { query: `?hub.mode=subscribe&hub.challenge=ok&hub.verify_token=${webhook().verifyToken}`, valid: (r) => r.body === "ok" });

// ── Signed in, read-only ──
export const whoAmI = (token = me().token) => call("get_auth_me", { token, valid: has("email") });
export const listUsers = (token) => call("get_auth_users", { token, valid: list() });
export const listJobs = (token) => call("get_jobs", { token, valid: list() });
export const listQuizzes = (token) => call("get_quizzes", { token, valid: list() });
export const openSheet = (token, query = "?tab=Content_Queue") => call("get_admin_sheet", { token, query });

// ── Writes: staging only ──
export const countVisit = () => call("post_views", { valid: (r) => r.json("views") > 0 });
export function logIn({ email, password } = me()) {
  const res = call("post_auth_login", { body: { email, password }, valid: has("token") });
  return res.status === 200 ? res.json("token") : null;
}
export function signUp() {
  const id = unique();
  const res = call("post_auth_register", { body: { name: `New ${id}`, email: `new-${id}@example.com`, password: `pw-${id}` }, expect: 201, valid: has("token") });
  return res.status === 201 ? res.json("token") : null;
}
export const googleLogIn = () => call("post_auth_google", { body: { accessToken: "staging" }, valid: has("token") });

const JOB = (id) => ({ title: `Load job ${id}`, company: "Example", location: "Pune", description: "Load test", link: "https://example.com" });
const QUIZ = (id) => ({ title: `Load quiz ${id}`, description: "Load test", link: "https://example.com" });
// Adds an item, edits it, then deletes that same item
function addEditDelete(kind, item, token) {
  const made = call(`post_${kind}`, { token, body: item, expect: 201, valid: has("_id") });
  if (made.status !== 201) return;
  const params = { id: made.json("_id") };
  pause(0.3, 0.8);
  call(`put_${kind}_id`, { token, params, body: { title: `${item.title} edited` }, valid: (r) => r.json("adminEdited") === true });
  pause(0.3, 0.8);
  call(`delete_${kind}_id`, { token, params, valid: has("message") });
}
export const manageJob = (token = admin().token) => addEditDelete("jobs", JOB(unique()), token);
export const manageQuiz = (token = admin().token) => addEditDelete("quizzes", QUIZ(unique()), token);
export function hideNews(token = admin().token) {
  const [first] = call("get_news", { query: "?limit=50" }).json();
  if (first) call("delete_news_id", { token, params: { id: first._id }, valid: has("message") });
}
export const editSheet = (token = admin().token) =>
  call("post_admin_sheet", { token, body: { tab: "Tech_Jobs", id: `TJ-${Math.floor(Math.random() * 280)}`, patch: { Status: "Active" } }, valid: has("row") });
// A comment arriving from Instagram, signed the way Meta signs it
export function instagramComment() {
  const id = unique();
  const body = JSON.stringify({ object: "instagram", entry: [{ id: "1000", changes: [{ field: "comments", value: { id: `c-${id}`, text: "JOB", from: { id: `u-${id}`, username: "staging" }, media: { id: "m1" } } }] }] });
  const signature = crypto.hmac("sha256", webhook().igSecret, body, "hex");
  return call("post_instagram_webhook", { body, headers: { "X-Hub-Signature-256": `sha256=${signature}` }, valid: (r) => r.body === "EVENT_RECEIVED" });
}
