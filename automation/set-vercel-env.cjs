// Collects every variable the Vercel project needs into automation/secrets/vercel.env (git-ignored).
// In Vercel: Project → Settings → Environment Variables → Import .env → pick that file.
// Run again after changing a key: the login secret and the cron secret stay the same.
// Prints names only. Run from the repo root:  node automation/set-vercel-env.cjs
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const dir = __dirname;
const root = path.join(dir, "..");
const { parse } = require(path.join(dir, "node_modules", "dotenv"));
const read = (file) => (fs.existsSync(path.join(root, file)) ? parse(fs.readFileSync(path.join(root, file))) : {});

const auto = read("automation/.env");
const api = read("backend/.env");
const site = read("frontend/.env");
const before = read("automation/secrets/vercel.env");
const random = () => crypto.randomBytes(32).toString("hex");

const vars = {
  // Website and API
  MONGO_URI: api.MONGO_URI || auto.MONGO_URI,
  // Signs logins. New for this project, so everyone logs in once more after the move
  JWT_SECRET: before.JWT_SECRET || random(),
  VITE_GOOGLE_CLIENT_ID: site.VITE_GOOGLE_CLIENT_ID,
  // Admin board, post links and the Instagram webhook
  SHEET_ID: auto.SHEET_ID,
  GOOGLE_SA_JSON_B64: auto.GOOGLE_SA_JSON_B64,
  IG_WEBHOOK_VERIFY_TOKEN: auto.IG_WEBHOOK_VERIFY_TOKEN,
  IG_APP_SECRET: auto.IG_APP_SECRET,
  IG_ACCESS_TOKEN: auto.IG_ACCESS_TOKEN,
  IG_USER_ID: auto.IG_USER_ID,
  IG_API_BASE: auto.IG_API_BASE,
  IG_API_VERSION: auto.IG_API_VERSION,
  WEBSITE_URL: auto.WEBSITE_URL,
  TIMEZONE: auto.TIMEZONE,
  POST_SLOTS_IST: auto.POST_SLOTS_IST,
  // "Post now" in /admin/feed: a fine-grained GitHub token for this repo, Actions read and write
  GH_DISPATCH_TOKEN: auto.GH_DISPATCH_TOKEN,
  // Lets Vercel's daily cron start the news run
  CRON_SECRET: before.CRON_SECRET || random(),
};
const keyFile = path.join(dir, "secrets", "google-sa.json");
if (fs.existsSync(keyFile)) vars.GOOGLE_SA_JSON_B64 = fs.readFileSync(keyFile).toString("base64");

const filled = Object.entries(vars).filter(([, v]) => v?.trim());
const out = path.join(dir, "secrets", "vercel.env");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, filled.map(([k, v]) => `${k}="${v.trim()}"`).join("\n") + "\n");

console.log(`Wrote ${out}\n  ${filled.map(([k]) => k).join("\n  ")}`);
const missing = Object.keys(vars).filter((k) => !vars[k]?.trim());
if (missing.length) console.log(`Missing: ${missing.join(", ")}`);
