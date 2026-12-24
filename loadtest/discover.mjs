// Finds every API endpoint by reading the code: Express routes in backend/ and the serverless
// functions in frontend/api/. Writes endpoints.json, which the k6 scripts and the report use.
//   node loadtest/discover.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const lineOf = (text, index) => text.slice(0, index).split("\n").length;
const slug = (method, route) => `${method}_${route.replace(/^\/api\//, "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/_+$/, "")}`.toLowerCase();

const DB_WRITE = /\.(create|save|insertMany|updateOne|updateMany|deleteOne|deleteMany|findByIdAndUpdate|findOneAndUpdate|findByIdAndDelete|findOneAndDelete)\(/;
const EXTERNAL = [
  ["Google sign-in", /googleapis\.com\/oauth2/],
  ["Google Sheets", /_lib\/(sheets|carousel|followgate)\.js/],
  ["Instagram", /_lib\/(instagram|followgate)\.js/],
  ["GitHub", /api\.github\.com/],
];

function expressEndpoints() {
  const server = read("backend/server.js");
  const files = Object.fromEntries([...server.matchAll(/const (\w+) = require\("\.\/(routes\/\w+)"\)/g)].map((m) => [m[1], `backend/${m[2]}.js`]));
  const controllers = fs.readdirSync(path.join(ROOT, "backend/controllers")).map((f) => read(`backend/controllers/${f}`)).join("\n");
  const bodyOf = (name) => controllers.match(new RegExp(`\\nconst ${name} = [\\s\\S]*?(?=\\nconst |\\nmodule\\.exports|\\n// @desc|\\n// ──)`))?.[0] || "";

  const found = [];
  for (const [, mount, name] of server.matchAll(/app\.use\("(\/api[^"]*)", (\w+)\)/g)) {
    const text = read(files[name]);
    for (const m of text.matchAll(/router\.(get|post|put|patch|delete)\("([^"]+)",\s*([^)]*)\)/g)) {
      const chain = m[3].split(",").map((s) => s.trim());
      const body = bodyOf(chain.at(-1));
      if (!body) throw new Error(`No handler found for ${m[1]} ${mount}${m[2]}`);
      const route = mount + (m[2] === "/" ? "" : m[2]);
      found.push({
        id: slug(m[1], route),
        method: m[1].toUpperCase(),
        path: route,
        access: chain.includes("adminOnly") ? "admin" : chain.includes("protect") ? "user" : "public",
        writes: DB_WRITE.test(body),
        cdnCached: /sendCached\(/.test(body),
        password: /matchPassword|User\.create/.test(body),
        external: EXTERNAL.filter(([, re]) => re.test(body)).map(([n]) => n),
        source: `${files[name]}:${lineOf(text, m.index)}`,
      });
    }
  }
  return found;
}

function functionEndpoints() {
  const found = [];
  for (const file of fs.readdirSync(path.join(ROOT, "frontend/api")).filter((f) => f.endsWith(".js") && f !== "index.js")) {
    const text = read(`frontend/api/${file}`);
    const route = `/api/${file.replace(/\.js$/, "")}`;
    const start = text.indexOf("export default async function handler");
    const methods = ["GET", "POST"].filter((m) => new RegExp(`req\\.method (===|!==) "${m}"`).test(text));
    for (const method of methods) {
      const at = text.indexOf(`req.method === "${method}"`, start);
      const admin = text.includes("requireAdmin(req)");
      const next = methods.map((m) => text.indexOf(`if (req.method === "${m}") {`, at + 1)).filter((i) => i > at);
      const block = at < 0 ? "" : text.slice(at, next.length ? Math.min(...next) : undefined);
      const actions = method === "POST" ? [...new Set([...text.matchAll(/body\.action === "([\w-]+)"/g)].map((m) => m[1]))] : [];
      found.push({
        id: slug(method, route),
        method,
        path: route,
        access: admin ? "admin" : method === "POST" && /validSignature\(/.test(text) ? "signed" : "public",
        writes: method === "POST",
        cdnCached: /s-maxage/.test(text),
        password: false,
        external: method === "GET" && /hub\.verify_token/.test(text) ? [] : EXTERNAL.filter(([, re]) => re.test(text)).map(([n]) => n),
        ...(actions.length ? { actions } : {}),
        ...(method === "GET" && /appendRow\(/.test(block) ? { note: "GET ?view=board also appends rows to the sheet" } : {}),
        source: `frontend/api/${file}:${lineOf(text, at < 0 ? start : at)}`,
      });
    }
  }
  return found;
}

export function discover() {
  const endpoints = [...expressEndpoints(), ...functionEndpoints()].map((e) => ({
    ...e,
    // Which k6 script covers it. Logging in changes nothing, but it's tested with the sign-up forms.
    category: e.writes || e.method !== "GET" ? "write" : e.access === "public" ? "public-read" : "auth-read",
  }));
  const functions = JSON.parse(read("frontend/vercel.json")).functions || {};
  for (const e of endpoints) {
    const own = `api/${e.path.split("/")[2]}.js`;
    e.maxDurationSeconds = (functions[own] || functions["api/index.js"])?.maxDuration ?? 300;
  }
  return endpoints;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const endpoints = discover();
  fs.writeFileSync(path.join(HERE, "endpoints.json"), JSON.stringify(endpoints, null, 2) + "\n");
  console.table(endpoints.map(({ method, path: p, access, writes, category, external, source }) => ({ method, path: p, access, writes, category, external: external.join(", "), source })));
}
