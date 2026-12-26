// Data everyone sees. Sent without the login header on purpose: Vercel's CDN answers these from
// its cache, and it never caches a request that carries one. Signed-in calls use axios.
export async function getPublic(path) {
  const res = await fetch(path);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.message || "");
  return data;
}

// Every page view counts: each open, refresh and page change in the app (App.jsx). The total the
// count returns goes straight to whoever shows it (onViews), so the footer is never behind.
let latest = null;
const shown = new Set();
export function countView() {
  fetch("/api/views", { method: "POST" })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (typeof data?.views !== "number") return;
      latest = data.views;
      shown.forEach((show) => show(latest));
    })
    .catch(() => {});
}

export function onViews(show) {
  shown.add(show);
  if (latest !== null) show(latest);
  return () => shown.delete(show);
}
