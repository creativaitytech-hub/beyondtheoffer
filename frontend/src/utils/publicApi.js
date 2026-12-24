// Data everyone sees. Sent without the login header on purpose: Vercel's CDN answers these from
// its cache, and it never caches a request that carries one. Signed-in calls use axios.
export async function getPublic(path) {
  const res = await fetch(path);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.message || "");
  return data;
}

// One visit per browser session. Later page loads only read the total, which the CDN serves.
let views = null;
export function siteViews() {
  views ??= (async () => {
    if (sessionStorage.getItem("bto-visit")) return (await getPublic("/api/views")).views;
    const res = await fetch("/api/views", { method: "POST" });
    if (!res.ok) return null;
    sessionStorage.setItem("bto-visit", "1");
    return (await res.json()).views;
  })().catch(() => null);
  return views;
}
