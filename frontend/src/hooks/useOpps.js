import { useState, useEffect } from "react";
import { getPublic } from "../utils/publicApi";

// Jobs and events in one shape, so every list renders the same row.
// kind: "tech" | "govt" | "job" | "event"
const batchText = (b) => (!b ? "" : /batch/i.test(b) ? b : `Batch ${b}`).replace(/^batch not stated[;,]?\s*/i, "");

export const fromJob = (j) => ({
  id: j._id,
  kind: j.jobKind || "job",
  title: j.title,
  org: j.company,
  // One line of facts; never repeat what the row already shows
  // Most company roles publish no closing date; say so rather than leave a gap
  meta: [j.location !== "India" && j.location, j.type !== "Full-time" && j.type, batchText(j.batch), !/^not (disclosed|stated)$/i.test(j.salary || "") && j.salary, !j.deadline && "Open until filled"]
    .filter(Boolean)
    .join(" · "),
  deadline: j.deadline,
  link: j.link,
  verified: j.verified === "Official" || j.verified === "Multi-source",
  createdAt: j.createdAt,
  updatedAt: j.updatedAt,
  raw: j,
});

export const fromEvent = (q) => ({
  id: q._id,
  kind: "event",
  title: q.title,
  org: q.organiser || q.platform,
  meta: [q.eventType && q.eventType[0].toUpperCase() + q.eventType.slice(1), q.prizes].filter(Boolean).join(" · "),
  deadline: q.deadline,
  link: q.link,
  verified: q.verified === "Official" || q.verified === "Multi-source",
  createdAt: q.createdAt,
  updatedAt: q.updatedAt,
  raw: q,
});

// A fresh copy is shown instantly when moving between pages; the network
// request is only repeated after the cache goes stale.
const TTL = 5 * 60_000;
let cache = null;
let inflight = null;

function loadOpps() {
  if (!inflight) {
    inflight = getPublic("/api/feed")
      .then(({ jobs, events, students }) => {
        cache = { items: [...jobs.map(fromJob), ...events.map(fromEvent)], students, at: Date.now() };
        return cache;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export default function useOpps() {
  // Captured once, so writing the cache does not re-run the effect.
  const [fresh] = useState(() => Boolean(cache && Date.now() - cache.at < TTL));
  const [state, setState] = useState(() => ({
    items: fresh ? cache.items : [],
    students: fresh ? cache.students : 0,
    loading: !fresh,
    error: "",
  }));

  useEffect(() => {
    if (fresh) return;

    let alive = true;
    loadOpps()
      .then(({ items, students }) => {
        if (alive) setState({ items, students, loading: false, error: "" });
      })
      .catch(() => {
        if (!alive) return;
        setState((s) =>
          s.items.length
            ? { ...s, loading: false }
            : { items: [], students: 0, loading: false, error: "Couldn't load openings. Check your connection and refresh." }
        );
      });

    return () => {
      alive = false;
    };
  }, [fresh]);

  return state;
}
