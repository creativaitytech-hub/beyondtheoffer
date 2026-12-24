// Public answers are kept on Vercel's CDN, so visitors are served without running the function.
// The CDN skips requests with a login header: the site fetches these without one
// (frontend/src/utils/publicApi.js). Only for successful, non-personal answers.
const sendCached = (res, body, seconds = 900) => {
  res.set("Cache-Control", `public, max-age=300, s-maxage=${seconds}, stale-while-revalidate=3600`);
  res.json(body);
};

module.exports = sendCached;
