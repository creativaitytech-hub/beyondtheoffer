import { useMemo } from "react";
import { Link } from "react-router-dom";
import useOpps from "../hooks/useOpps";
import usePageMeta from "../hooks/usePageMeta";
import { daysUntil } from "../utils/deadline";

const ROWS = 5;
const KIND = { tech: "Tech", govt: "Govt", job: "Job", event: "Hackathon" };
const TILES = [
  { key: "tech", label: "Tech jobs", kinds: ["tech", "job"] },
  { key: "govt", label: "Govt jobs", kinds: ["govt"] },
  { key: "event", label: "Hackathons", kinds: ["event"] },
];

// schema.org JobPosting so search engines can list jobs
function jobJsonLd({ raw: j }) {
  const data = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: j.title,
    description: j.description,
    datePosted: j.createdAt,
    hiringOrganization: { "@type": "Organization", name: j.company },
    jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: j.location, addressCountry: "IN" } },
    url: j.link,
    validThrough: j.deadline,
  };
  // Escape "<" so a title containing "</script>" can't break out of the tag
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

const daysText = (n) => (n === 0 ? "Today" : n === 1 ? "1 day" : `${n} days`);
const tone = (n) => (n <= 1 ? "urgent" : n <= 7 ? "soon" : "later");

// For visitors: one line on what this is, live counts, the next deadlines, and one way in.
function Landing() {
  usePageMeta(null, "Verified tech jobs, government notifications and hackathons for students in India.");
  const { items, loading, error } = useOpps();

  // Still open: no closing date, or closing today or later
  const open = useMemo(() => items.filter((o) => (daysUntil(o.deadline) ?? 0) >= 0), [items]);
  const next = useMemo(
    () =>
      open
        .filter((o) => daysUntil(o.deadline) !== null)
        .sort((a, b) => daysUntil(a.deadline) - daysUntil(b.deadline))
        .slice(0, ROWS),
    [open]
  );

  return (
    <div className="landing">
      <section className="hero">
        <p className="hero-eyebrow">Updated every morning</p>
        <h1>Verified openings for students in India.</h1>
        <p className="hero-lead">Tech jobs, government notifications and hackathons, checked at the source and sorted by when they close.</p>
        <div className="hero-actions">
          <Link to="/register" className="btn btn-primary">Create free account</Link>
          <Link to="/login" className="text-link">Log in</Link>
        </div>
      </section>

      <section className="tiles" aria-label="Open right now" aria-busy={loading}>
        {TILES.map((t) => (
          <Link key={t.key} to="/register" className={`tile tile-${t.key}`}>
            <span className="tile-count">{loading ? "–" : open.filter((o) => t.kinds.includes(o.kind)).length}</span>
            <span className="tile-label">{t.label}</span>
          </Link>
        ))}
      </section>

      <section className="soon" aria-labelledby="soon-title" aria-busy={loading}>
        <h2 id="soon-title">Closing soon</h2>
        {!loading && next.length === 0 ? (
          <p className="soon-note">{error || "New openings land every morning."}</p>
        ) : (
          <ul>
            {(loading ? Array.from({ length: ROWS }, () => null) : next).map((o, i) => {
              const n = o && daysUntil(o.deadline);
              return (
                <li key={o?.id || i}>
                  {o ? (
                    <Link to="/register" className="soon-row">
                      <span className="soon-body">
                        <span className="soon-title">{o.title}</span>
                        <span className="soon-org">{KIND[o.kind]} · {o.org}</span>
                      </span>
                      <span className={`soon-days is-${tone(n)}`}>{daysText(n)}</span>
                    </Link>
                  ) : (
                    <span className="soon-row" aria-hidden="true">
                      <span className="soon-body"><span className="soon-wait" /><span className="soon-wait is-short" /></span>
                    </span>
                  )}
                  {o && o.kind !== "event" && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jobJsonLd(o) }} />}
                </li>
              );
            })}
          </ul>
        )}
        <Link to="/register" className="soon-all">See every opening</Link>
      </section>

      <ul className="promises" aria-label="Why students use it">
        <li><b>Checked at the source.</b> Every listing is matched against the company, department or organiser.</li>
        <li><b>Only official links.</b> Apply links open the official page. We never ask for money.</li>
        <li><b>Gone when closed.</b> Expired openings come down by themselves.</li>
      </ul>
    </div>
  );
}

export default Landing;
