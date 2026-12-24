// Shortens an opening's role, dates and pay to fit a line on the job reel (lib/metroReel.js).

import { EMOJI } from "./post.js";

const FACT_LABEL = /^(stipend|salary|posts|prizes)$/i;
// Draft lines carry no labels: "Bengaluru · Stipend ₹50,000/month" → "Stipend ₹50,000/month"
const FACT_TEXT = /(stipend|salary|ctc|₹|\blpa\b|vacanc|\bposts\b|prize)/i;

export const short = (s, max) => {
  const text = String(s || "").replace(EMOJI, "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const at = Math.max(cut.lastIndexOf(","), cut.lastIndexOf(":"), cut.lastIndexOf(" - "), cut.lastIndexOf(" ("));
  return (at > max * 0.5 ? cut.slice(0, at) : cut.replace(/\s+\S*$/, "")).trim();
};
// "13 Nov 2026" → "13 Nov"
export const dayMonth = (value) => String(value).replace(/\s+\d{4}$/, "");

// "₹80,000-1,50,000/month" → "₹80k-1.5 lakh/month", so a pay range fits a line without being cut mid-number
export const compactPay = (s) => {
  const text = String(s).replace(/\b(\d{1,2}),(\d{2}),000\b/g, (_, a, b) => `${a}${b === "00" ? "" : `.${b.replace(/0$/, "")}`} lakh`);
  return /\d\s*(?:[-–]|to)\s*₹?\s*\d/.test(text) ? text.replace(/\b(\d{1,3}),000\b/g, "$1k") : text;
};

export function rawFact(card) {
  const labelled = card.rows?.find((r) => FACT_LABEL.test(r.label));
  if (labelled) return /^posts$/i.test(labelled.label) && /^\d[\d,]*$/.test(labelled.value) ? `${labelled.value} posts` : labelled.value;
  const value = card.rows?.find((r) => !r.label && FACT_TEXT.test(r.value))?.value;
  return value && (value.split(/\s+·\s+/).find((part) => FACT_TEXT.test(part)) || value).replace(/^(stipend|salary|ctc)\s*:?\s*/i, "");
}

// "Software Engineer Intern" → "software engineer intern"; acronyms (SDE, AI, GATE) stay as they are
const casual = (s) => s.split(/\s+/).map((w) => (/^[A-Z0-9&.+/-]{2,}$/.test(w) ? w : w.toLowerCase())).join(" ");

// "ASIC Engineer, New College Graduate 2027" → "ASIC engineer": the first clause is what you'd say
export function roleOf(c) {
  const title = String(c.title || "");
  const role = !c.company ? title : title.toLowerCase().endsWith(c.company.toLowerCase()) ? title.slice(0, -c.company.length).replace(/[\s,·|-]+$/, "") : title;
  return casual(role.split(/\s*(?:,|:|\(|\s[-–]\s|\band\b|\bwith\b|\bfor\b)\s*/i)[0].split(/\s+/).slice(0, 4).join(" "));
}
