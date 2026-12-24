// Public answers, cached twice:
// 1. On Vercel's CDN, so most visitors never run the function. The CDN skips requests with a login
//    header: the site fetches these without one (frontend/src/utils/publicApi.js).
// 2. In the running function for a minute. When a rush arrives on an empty CDN, everyone shares one
//    database read instead of starting hundreds.
const KEEP_MS = 60_000;
const kept = new Map(); // key → { at, json: Promise<string> }

const sendCached = async (res, key, load, seconds = 900) => {
  let entry = kept.get(key);
  if (!entry || Date.now() - entry.at > KEEP_MS) {
    entry = { at: Date.now(), json: load().then(JSON.stringify) };
    kept.set(key, entry);
  }
  try {
    const json = await entry.json;
    res.set("Cache-Control", `public, max-age=300, s-maxage=${seconds}, stale-while-revalidate=3600`);
    res.type("json").send(json);
  } catch (error) {
    if (kept.get(key) === entry) kept.delete(key); // the next request tries again
    res.status(500).json({ message: error.message });
  }
};

module.exports = sendCached;
