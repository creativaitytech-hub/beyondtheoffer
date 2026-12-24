// Job posts (tech, govt, events) → "the 2026 batch line", a metro-map Reel, 1080x1920 H.264, about
// 27-30 s, drawn entirely in templates/metro.html (no footage, no voice; music plus a station chime):
//   intro   "THE 2026 BATCH LINE" / "5 companies hiring *2026 batch*" over the whole line, every
//           station's logo up                                                                  frame 0
//   item    the train runs from YOU to each company's station with the camera riding behind; the
//           departure board flips to the name (stop 2/5), a boarding pass prints: from your batch,
//           to the company, role, gate = city, fare = pay. Caption one phrase at a time:
//           "Next stop: *Qualcomm*" / "hiring associate developers" / "for *2024-26 batch*" / "reportedly pays *₹14-22 LPA*"
//   wait    after the second stop, a platform announcement: every apply link is free on the site
//   outro   "Tag a *2026 batch* friend who needs this ride." / "Comment *JOB* and we'll DM every link."
// Why this shape (Dec 7): the owner liked a "companies hiring" map reel (a list the viewer can place,
// numbers on every card, a reason to send it on) but wanted our own look, not that page's template.
// Pay from an aggregator or an estimate says "reportedly", never shown as the company's figure.

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { ROOT, WEBSITE_URL } from "./config.js";
import { getBrowser } from "./render.js";
import { postDeck, profilePicture } from "./post.js";
import { logoFor } from "./logos.js";
import { pickMusic } from "./music.js";
import { ffmpegPath } from "../reels.js";
import { short, dayMonth, compactPay, rawFact, roleOf } from "./facts.js";
import { batchYears, batchLabel } from "../../frontend/api/_lib/queue.js";

const FPS = 30;
const TEMPLATE = path.join(ROOT, "templates", "metro.html");
const SECONDS = { intro: 2.8, item: 4.1, wait: 3.0, outro: 4.6 };
// How long the train takes between stations; the board settles and the pass prints after
const TRAVEL = 1.15;
const CHIME = "0.22*(lt(t,0.32)*sin(2*PI*659*t)*exp(-5*t)+gte(t,0.32)*sin(2*PI*523*(t-0.32))*exp(-4*(t-0.32)))";
const MAX_ITEMS = 5;
// The grid cover: the title over the whole line with every logo up, on screen from the first frame
export const COVER_AT = 0.8;
export const REEL_CATEGORIES = ["tech", "govt", "events"];

const DEADLINE_LABEL = /^(apply by|last date|register by|deadline)$/i;
const value = (card, label) => card.rows?.find((r) => label.test(r.label))?.value;

// The boarding-pass gate: the city as an airport-style code ("Bengaluru, Hyderabad" → "BLR")
const CODES = { bengaluru: "BLR", bangalore: "BLR", hyderabad: "HYD", mumbai: "BOM", pune: "PNQ", chennai: "MAA", delhi: "DEL", "new delhi": "DEL",
  gurugram: "GGN", gurgaon: "GGN", noida: "NOI", kolkata: "CCU", ahmedabad: "AMD", kochi: "COK", jaipur: "JAI", lucknow: "LKO", chandigarh: "IXC",
  indore: "IDR", coimbatore: "CJB", thiruvananthapuram: "TRV", trivandrum: "TRV", bhubaneswar: "BBI", nagpur: "NAG", mysuru: "MYQ", mysore: "MYQ", vadodara: "BDQ" };
function codeOf(card) {
  const where = String(value(card, /^location$/i) || "").replace(/\s*\(.*?\)/g, "");
  if (!where) return "";
  if (/remote|work from home|wfh/i.test(where)) return "WFH";
  if (/pan[- ]?india|across india|all india|multiple|various/i.test(where)) return "IND";
  const city = where.split(/[,/|;]| or | and /i)[0].trim().toLowerCase();
  return CODES[city] || city.replace(/[^a-z]/g, "").slice(0, 3).toUpperCase();
}

// The sheet row's full Eligibility_Batch when there is one (the card's row is cut to fit a slide)
function yearsOf(card, item) {
  const stated = batchYears(item?.Eligibility_Batch || value(card, /^eligibility$/i));
  if (stated.length) return stated;
  const text = [card.title, ...(card.rows || []).map((r) => r.value)].join(" ");
  return [...new Set([...text.matchAll(/\b(20[2-3]\d)\s*(?:batch(?:es)?|grads?|graduates?|freshers|pass(?:ing)?[- ]?outs?)\b/gi)].map((m) => +m[1]))].sort();
}

// "₹5,00,000 - 45,00,000 per year" → "₹5-45 LPA"; anything else compacted to fit the amber card
function payOf(card) {
  const raw = rawFact(card);
  if (!raw || !/₹|rs\.?|lpa|lakh|\d/i.test(raw) || /posts$/i.test(raw)) return "";
  // "₹14-22 L" / "3.5L" mean lakh
  const text = compactPay(raw.replace(/(\d)\s*L\b/g, "$1 lakh")).replace(/\s+(?:per annum|p\.a\.?|per year|annually)\b|\s*\/\s*(?:year|yr)\b/gi, " LPA").replace(/\s+lakh\s+LPA/i, " LPA");
  const lakhs = text.match(/₹?\s*([\d.]+)\s*(?:lakh)?\s*(?:[-–]|to)\s*₹?\s*([\d.]+)\s*(?:lakh|lpa)/i);
  if (lakhs) return `₹${lakhs[1]}-${lakhs[2]} LPA`;
  return short(text.replace(/\s*for\s+\d+\s+months?.*$/i, ""), 18);
}

// Pure: deck (lib/post.js) → what the template draws and when
export function planMetroReel(row, category, deck, { sheetItems = [], reported = [], picture = null, seed = row.ID } = {}) {
  const cards = deck.map((d) => d.slide).filter((s) => s.type === "item" && (s.company || s.title)).slice(0, MAX_ITEMS);
  if (!cards.length) throw new Error("no openings to put in a reel");
  const keyword = deck.find((d) => d.slide.type === "profile")?.slide.keyword || "JOB";
  const n = cards.length;
  const sheet = (i) => (sheetItems.length === cards.length ? sheetItems[i] : null);
  const allYears = [...new Set(cards.flatMap((c, i) => yearsOf(c, sheet(i))))].sort();
  const batch = batchLabel(allYears);
  const anyIntern = cards.every((c) => /intern|apprentice/i.test(c.title));
  const who = batch ? `${batch} batch` : anyIntern ? "students" : "freshers";
  const noun = category === "govt" ? (n === 1 ? "department" : "departments") : n === 1 ? "company" : "companies";
  // "2022 to 2029 batch" is long for the pass; "2022-29" says the same
  const span = (years) => (years.length > 2 ? `${years[0]}-${String(years.at(-1)).slice(2)}` : years.join(" & "));

  const items = cards.map((c, i) => {
    const company = short(c.company || c.title, 22);
    const role = roleOf(c) || (category === "events" ? "teams" : "freshers");
    const years = yearsOf(c, sheet(i));
    // pay never breaks across lines: "₹14-22 LPA" stays whole
    const pay = payOf(c).replace(/-/g, "\u2011").replace(/ /g, "\u00a0");
    const deadline = c.rows?.find((r) => DEADLINE_LABEL.test(r.label) && r.value !== "Open until filled");
    const when = deadline ? `${/register/i.test(deadline.label) ? "register" : "apply"} by ${dayMonth(deadline.value)}` : "";
    const forWho = years.length ? `${batchLabel(years)} batch` : /intern/i.test(c.title) ? "students" : "freshers";
    return {
      company,
      logo: c.logo || null,
      code: codeOf(c),
      from: years.length ? `${span(years)} batch` : /intern/i.test(c.title) ? "Students" : "Freshers",
      role: short(role, 36),
      fareLabel: pay ? "PAY" : deadline ? "APPLY BY" : "STATUS",
      fare: pay || (deadline ? dayMonth(deadline.value) : "Open now"),
      fareNote: pay && reported[i] ? "REPORTED" : pay && when ? when.toUpperCase() : "",
      // One phrase at a time, the way the caption of a voiced reel reads
      phrases: [
        `Next stop: *${company}*`,
        category === "events" ? "open for teams" : `hiring ${short(role, 34)}`,
        `for *${forWho}*`,
        pay ? `${reported[i] ? "reportedly pays" : "pays"} *${pay}*` : when ? `*${when}*` : "*apply early*",
      ],
    };
  });

  const segments = [];
  let start = 0;
  const add = (kind, extra = {}) => {
    segments.push({ kind, start: Number(start.toFixed(3)), dur: SECONDS[kind], ...extra });
    start += SECONDS[kind];
  };
  add("intro");
  items.forEach((_, i) => {
    add("item", { i });
    // the site plug after the second stop, while people are still watching
    if (i === 1 && n >= 3) add("wait");
  });
  add("outro");

  return {
    seed,
    travel: TRAVEL,
    lineName: `THE ${who.toUpperCase()} LINE`,
    lineCode: `LINE ${allYears.at(-1) || "IN"}`,
    title: `${n} ${noun} hiring *${who}*`,
    items,
    site: WEBSITE_URL.replace(/^https?:\/\//, "").replace(/\/$/, ""),
    picture,
    annTitle: "Every apply link is *free*.",
    annSub: "All of them, daily, in our WhatsApp community (link in bio)",
    closing: [`Tag a *${who}* friend who needs this ride.`, `Comment *${keyword}* and we'll DM every link.`],
    segments,
    // when the train pulls into each station, for the chime
    arrivals: segments.filter((x) => x.kind === "item").map((x) => Number((x.start + TRAVEL - 0.1).toFixed(3))),
    total: Number(start.toFixed(3)),
  };
}

function run(cmd, args) {
  const p = spawn(cmd, args, { stdio: ["pipe", "ignore", "pipe"] });
  let err = "";
  p.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
  const done = new Promise((resolve, reject) => {
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${err.slice(-1500)}`))));
  });
  return { proc: p, done };
}

export async function buildJobReel(row, outDir, { category = "tech", items, variant = 0 } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const { deck, items: kept, left } = await postDeck(row, { category, items });
  const cards = deck.map((d) => d.slide).filter((s) => s.type === "item");
  for (const c of cards) c.logo = c.lookup ? await logoFor(c.lookup).catch(() => null) : null;
  const reported = cards.length === kept.length ? kept.map((it) => /unofficial|aggregator|expected|estimate|glassdoor|ambitionbox|\bper [a-z]/i.test(`${it.Salary_Stipend || ""} ${it.Prizes_Perks || ""}`)) : [];
  const seed = `${row.ID}|${variant}`;
  const plan = planMetroReel(row, category, deck, { sheetItems: kept, reported, picture: await profilePicture().catch(() => null), seed });
  const ffmpeg = await ffmpegPath();
  const music = await pickMusic(seed, ffmpeg);
  const total = plan.total;

  const file = path.join(outDir, "reel.mp4");
  const { proc, done } = run(ffmpeg, [
    "-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "png", "-i", "-",
    "-ss", music.start.toFixed(2), "-i", music.file,
    // A two-note station chime (E5 then C5, fading) each time the train pulls in
    "-f", "lavfi", "-i", `aevalsrc='${CHIME}|${CHIME}':s=44100:d=1.2`,
    "-filter_complex",
    `[0:v]noise=alls=3:allf=t,format=yuv420p[v];` +
      `[1:a]atrim=0:${total},asetpts=PTS-STARTPTS,afade=t=in:d=0.15,afade=t=out:st=${(total - 1).toFixed(2)}:d=1,volume=0.8,aformat=sample_rates=44100:channel_layouts=stereo[m];` +
      `[2:a]asplit=${plan.arrivals.length}${plan.arrivals.map((_, i) => `[c${i}]`).join("")};` +
      plan.arrivals.map((at, i) => `[c${i}]adelay=${Math.round(at * 1000)}|${Math.round(at * 1000)}[d${i}];`).join("") +
      `[m]${plan.arrivals.map((_, i) => `[d${i}]`).join("")}amix=inputs=${plan.arrivals.length + 1}:normalize=0:duration=first[a]`,
    "-map", "[v]", "-map", "[a]", "-t", total.toFixed(2),
    "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-maxrate", "9M", "-bufsize", "18M", "-profile:v", "high",
    "-r", String(FPS), "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-movflags", "+faststart",
    file,
  ]);
  const browser = await getBrowser();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  const cdp = await page.context().newCDPSession(page);
  try {
    await page.goto(pathToFileURL(TEMPLATE).href, { waitUntil: "networkidle" }).catch(() => page.goto(pathToFileURL(TEMPLATE).href));
    // Each font face loads on first use; load them all now, or the first frames miss a line
    await page.evaluate(() =>
      Promise.all(["500 100px", "700 100px"].map((f) => document.fonts.load(`${f} "Space Grotesk"`)).concat(
        ["500 30px", "700 30px"].map((f) => document.fonts.load(`${f} "JetBrains Mono"`))))
    );
    await page.evaluate((d) => window.setup(d), plan);
    await page.evaluate(() => window.seek(0));
    await page.waitForTimeout(200);
    const frames = Math.ceil(total * FPS);
    for (let f = 0; f < frames; f++) {
      await page.evaluate((t) => window.seek(t), f / FPS);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true });
      if (!proc.stdin.write(Buffer.from(data, "base64"))) await new Promise((r) => proc.stdin.once("drain", r));
    }
  } finally {
    proc.stdin.end();
    await cdp.detach().catch(() => {});
    await page.close();
  }
  await done;

  const cover = path.join(outDir, "cover.jpg");
  const shot = run(ffmpeg, ["-y", "-ss", String(COVER_AT), "-i", file, "-frames:v", "1", "-q:v", "2", cover]);
  shot.proc.stdin.end();
  await shot.done;

  // scenes/clips keep the shape the callers log
  const scenes = plan.segments.map((s) => ({ ...s, items: s.kind === "item" ? plan.items[s.i].phrases.map((text) => ({ text })) : [{ text: s.kind }] }));
  return { file, cover, seconds: total, scenes, clips: scenes.map(() => ({ about: "drawn map", id: "-" })), track: music.title, left };
}
