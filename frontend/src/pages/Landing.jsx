import { useMemo } from "react";
import { Link } from "react-router-dom";
import useOpps from "../hooks/useOpps";
import usePageMeta from "../hooks/usePageMeta";
import { daysUntil } from "../utils/deadline";

const ROWS = 5;
const KIND = { tech: "Tech", govt: "Govt", job: "Job", event: "Event" };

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

// Days left as two split-flap tiles, like a station board
function Flaps({ days, row }) {
  const digits = String(Math.min(days, 99)).padStart(2, "0");
  return (
    <span className="flaps" role="img" aria-label={days === 0 ? "Closes today" : `${days} ${days === 1 ? "day" : "days"} left`}>
      {[...digits].map((d, i) => (
        <b key={i} style={{ animationDelay: `${row * 90 + i * 60}ms` }}>{d}</b>
      ))}
    </span>
  );
}

function Board({ rows, loading, error }) {
  return (
    <section className="board" aria-busy={loading} aria-labelledby="board-title">
      <header className="board-head">
        <h2 id="board-title">Closing next</h2>
        <span>days left</span>
      </header>
      {!loading && rows.length === 0 ? (
        <p className="board-note">{error || "New openings land every morning."}</p>
      ) : (
        <ul>
          {(loading ? Array.from({ length: ROWS }, () => null) : rows).map((o, i) => (
            <li key={o?.id || i}>
              {o ? (
                <Link to="/register" className="board-row">
                  <span className="board-body">
                    <span className="board-title">{o.title}</span>
                    <span className="board-org"><i className={`dot dot-${o.kind}`} />{KIND[o.kind]}, {o.org}</span>
                  </span>
                  <Flaps days={daysUntil(o.deadline)} row={i} />
                </Link>
              ) : (
                <span className="board-row" aria-hidden="true">
                  <span className="board-body"><span className="board-wait" /><span className="board-wait is-short" /></span>
                  <span className="flaps"><b /><b /></span>
                </span>
              )}
              {o && o.kind !== "event" && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jobJsonLd(o) }} />}
            </li>
          ))}
        </ul>
      )}
      <Link to="/register" className="board-all">See all openings</Link>
    </section>
  );
}

// For visitors: what this is, the next few deadlines, and one way in.
function Landing() {
  usePageMeta(null, "Verified tech jobs, government notifications and hackathons for students in India.");
  const { items, students, loading, error } = useOpps();

  const next = useMemo(
    () =>
      items
        .filter((o) => (daysUntil(o.deadline) ?? -1) >= 0)
        .sort((a, b) => daysUntil(a.deadline) - daysUntil(b.deadline))
        .slice(0, ROWS),
    [items]
  );

  return (
    <div className="landing">
      <section className="hero">
        <h1>Every opening, before it closes.</h1>
        <p>
          Verified jobs, government notifications and hackathons for students in India. Updated every
          morning, in the order they close.
        </p>
        <div className="hero-actions">
          <Link to="/register" className="btn btn-primary">Create free account</Link>
          <Link to="/login" className="text-link">Log in</Link>
        </div>
        <p className="hero-trust">
          Free for students. Only official links.
          {students > 0 && ` ${students.toLocaleString("en-IN")} students already use it.`}
        </p>
      </section>

      <Board rows={next} loading={loading} error={error} />

      <section className="promises" aria-label="How it works">
        <div>
          <h2>Checked at the source</h2>
          <p>We check listings against the company, department or organiser before they go up.</p>
        </div>
        <div>
          <h2>Straight to the official page</h2>
          <p>Apply links open the official page itself. We never ask for money.</p>
        </div>
        <div>
          <h2>Gone when it's closed</h2>
          <p>Expired openings come down by themselves, so you never fill a form that no longer counts.</p>
        </div>
      </section>
    </div>
  );
}

export default Landing;
