// Posts each published Instagram post's apply links into the WhatsApp community and the WhatsApp
// channel (CHANNEL_URL; this number must be the channel's owner or an admin), from GitHub
// Actions, no Vercel. WhatsApp has no official API for communities, so this signs in as a linked
// device (like WhatsApp Web) with Baileys. The session lives in MongoDB (collection
// whatsapp_auth): every run downloads it into a temp folder, and writes back what changed.
//   node whatsapp.js --login        scan the QR once (WhatsApp → Linked devices → Link a device)
//   node whatsapp.js --pair 91XXXXXXXXXX   same, with an 8-letter code instead of the QR
// WHATSAPP=off stops the posts. WA_GROUP_JID / WA_CHANNEL_JID override what the invite links
// resolve to; WHATSAPP_CHANNEL=off posts to the community only.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MongoClient } from "mongodb";
import { COMMUNITY_URL, CHANNEL_URL } from "../../frontend/api/_lib/replies.js";
import { readTab } from "./sheets.js";
import { WEBSITE_URL } from "./config.js";
import { CATEGORIES } from "../../frontend/api/_lib/carousel.js";

const COLLECTION = "whatsapp_auth";
const META = "_meta"; // the announcement group's JID, found once from the invite link

export const whatsappOn = () => !/^(off|false|0|no)$/i.test(String(process.env.WHATSAPP || "").trim());

async function withAuthStore(fn) {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set (the WhatsApp session is kept in MongoDB)");
  const client = new MongoClient(process.env.MONGO_URI);
  await client.connect();
  const col = client.db().collection(COLLECTION);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bto-wa-"));
  try {
    const before = new Map();
    for (const doc of await col.find({ _id: { $ne: META } }).toArray()) {
      fs.writeFileSync(path.join(dir, doc._id), doc.data);
      before.set(doc._id, doc.data);
    }
    const meta = (await col.findOne({ _id: META })) || {};
    const saveMeta = (patch) => col.updateOne({ _id: META }, { $set: patch }, { upsert: true });
    const result = await fn({ dir, meta, saveMeta, hasSession: before.has("creds.json") });

    // Only the session files Baileys changed or added go back; deleted ones are removed
    const files = fs.readdirSync(dir).filter((f) => !/\.(tmp|bak)$/.test(f));
    const ops = [];
    for (const f of files) {
      const data = fs.readFileSync(path.join(dir, f), "utf8");
      if (before.get(f) !== data) ops.push({ replaceOne: { filter: { _id: f }, replacement: { data }, upsert: true } });
      before.delete(f);
    }
    for (const gone of before.keys()) ops.push({ deleteOne: { filter: { _id: gone } } });
    if (ops.length) await col.bulkWrite(ops);
    return result;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    await client.close();
  }
}

// Opens a socket and resolves once it is connected. The first pairing ends with a "restart
// required" close, which is expected: connect again with the new credentials.
async function connect(dir, { qr = false, pairPhone = "" } = {}) {
  const baileys = await import("@whiskeysockets/baileys");
  const makeWASocket = baileys.default;
  const { useMultiFileAuthState, DisconnectReason, Browsers } = baileys;
  const pino = (await import("pino")).default;
  const { state, saveCreds } = await useMultiFileAuthState(dir);

  const open = () =>
    new Promise((resolve, reject) => {
      const sock = makeWASocket({
        auth: state,
        logger: pino({ level: "silent" }),
        browser: Browsers.ubuntu("BeyondTheOffer"),
        markOnlineOnConnect: false,
        syncFullHistory: false,
      });
      sock.ev.on("creds.update", saveCreds);
      let asked = false;
      sock.ev.on("connection.update", async (u) => {
        if (u.qr && pairPhone && !asked) {
          asked = true;
          const code = await sock.requestPairingCode(pairPhone.replace(/\D/g, ""));
          console.log(`\nOn the phone: WhatsApp → Linked devices → Link a device → Link with phone number instead\nCode: ${code}\n`);
        } else if (u.qr && qr) {
          const qrcode = (await import("qrcode-terminal")).default;
          console.log("\nOn the phone: WhatsApp → Linked devices → Link a device, and scan this:\n");
          qrcode.generate(u.qr, { small: true });
          // The same QR as a picture, opened on screen (it changes every ~20 s while unscanned)
          const file = path.join(os.tmpdir(), "bto-whatsapp-qr.png");
          await (await import("qrcode")).default.toFile(file, u.qr, { width: 480 });
          if (process.platform === "win32") (await import("node:child_process")).spawn("cmd", ["/c", "start", "", file], { detached: true, stdio: "ignore" }).unref();
          console.log(`QR image: ${file}`);
        } else if (u.qr) {
          sock.end();
          reject(new Error("WhatsApp isn't linked (or was logged out): run `node whatsapp.js --login` on the laptop"));
        }
        if (u.connection === "open") resolve(sock);
        if (u.connection === "close") {
          const code = u.lastDisconnect?.error?.output?.statusCode;
          if (code === DisconnectReason.restartRequired) return open().then(resolve, reject);
          if (code === DisconnectReason.loggedOut) return reject(new Error("WhatsApp logged this device out: run `node whatsapp.js --login` again"));
          reject(new Error(`WhatsApp connection closed (${code || u.lastDisconnect?.error?.message || "unknown"})`));
        }
      });
    });
  return open();
}

const settle = (ms) => new Promise((r) => setTimeout(r, ms));

async function closeSock(sock) {
  // Let the acks and the key updates land before the session is written back
  await settle(4000);
  sock.end(undefined);
}

export async function login({ pairPhone = "" } = {}) {
  return withAuthStore(async ({ dir }) => {
    const sock = await connect(dir, { qr: !pairPhone, pairPhone });
    console.log(`Linked as ${sock.user?.id}. The session is saved; GitHub Actions can post now.`);
    await closeSock(sock);
  });
}

// The community's announcement group (where admins post); an invite to a plain group is that group
async function announceJid(sock, meta, saveMeta) {
  if (process.env.WA_GROUP_JID) return process.env.WA_GROUP_JID;
  const code = COMMUNITY_URL.split("/").pop();
  if (meta.jid && meta.code === code) return meta.jid;
  const info = await sock.groupGetInviteInfo(code);
  let jid = info.id;
  if (info.isCommunity) {
    const groups = Object.values(await sock.groupFetchAllParticipating());
    const announce = groups.find((g) => g.isCommunityAnnounce && g.linkedParent === info.id);
    if (!announce) throw new Error(`Couldn't find the announcements group of "${info.subject}"; is this number in the community?`);
    jid = announce.id;
  }
  await saveMeta({ jid, code });
  return jid;
}

// Link to one channel message: whatsapp.com/channel/<code>/<server id>. A send doesn't wait for
// the server's ack, so the server id is read back from the channel's newest messages: the one
// with our message id, or the newest one.
async function channelMessageLink(sock, jid, msgId) {
  const node = await sock.query({
    tag: "iq",
    attrs: { id: sock.generateMessageTag(), type: "get", xmlns: "newsletter", to: "s.whatsapp.net" },
    content: [{ tag: "messages", attrs: { type: "jid", jid, count: "5" } }],
  });
  const all = [];
  const walk = (n) => (n?.tag === "message" && n.attrs?.server_id ? all.push(n.attrs) : Array.isArray(n?.content) && n.content.forEach(walk));
  walk(node);
  const hit = all.find((m) => m.id === msgId) || all.sort((a, b) => Number(b.server_id) - Number(a.server_id))[0];
  return hit ? `${CHANNEL_URL}/${hit.server_id}` : "";
}

// The channel's JID (…@newsletter), found once from its invite link
async function channelJid(sock, meta, saveMeta) {
  if (process.env.WA_CHANNEL_JID) return process.env.WA_CHANNEL_JID;
  const code = CHANNEL_URL.split("/").pop();
  if (meta.channelJid && meta.channelCode === code) return meta.channelJid;
  const info = await sock.newsletterMetadata("invite", code);
  if (!info?.id) throw new Error(`Couldn't find the WhatsApp channel ${CHANNEL_URL}`);
  await saveMeta({ channelJid: info.id, channelCode: code });
  return info.id;
}

const channelOn = () => Boolean(CHANNEL_URL) && !/^(off|false|0|no)$/i.test(String(process.env.WHATSAPP_CHANNEL || "").trim());

export async function listGroups() {
  return withAuthStore(async ({ dir }) => {
    const sock = await connect(dir);
    for (const g of Object.values(await sock.groupFetchAllParticipating())) {
      const kind = g.isCommunity ? "community" : g.isCommunityAnnounce ? "announcements" : "group";
      console.log(`${g.id}  ${kind}  ${g.subject}${g.linkedParent ? `  (in ${g.linkedParent})` : ""}`);
    }
    if (channelOn()) {
      const c = await sock.newsletterMetadata("invite", CHANNEL_URL.split("/").pop()).then((m) => (m?.id ? sock.newsletterMetadata("jid", m.id) : m)).catch((e) => ({ error: e.message }));
      console.log(c?.id ? `${c.id}  channel  ${c.thread_metadata?.name?.text || c.name || ""}  (you: ${c.viewer_metadata?.role || "not an admin"})` : `channel ${CHANNEL_URL}: ${c?.error || "not found"}`);
      if (c?.id) console.log(`newest channel post: ${await channelMessageLink(sock, c.id).catch((e) => e.message)}`);
    }
    await closeSock(sock);
  });
}

// Content_Queue row → the openings it carries, with label, apply link and last date
export async function openingsForRow(row) {
  const ids = new Set(String(row?.Item_IDs || "").split(/[,\s]+/).filter(Boolean));
  const pick = {
    Tech_Jobs: (r) => [`${r.Company} · ${r.Role}`, r.Apply_Link, r.Eligibility_Batch],
    Govt_Jobs: (r) => [`${r.Organisation} · ${r.Post_Exam}`, r.Official_Link || r.Notification_Link, ""],
    Hackathons_Quizzes: (r) => [r.Name, r.Link, ""],
    Tech_News: (r) => [r.Headline, r.Link, "", "Read"],
  };
  const dates = Object.fromEntries(Object.values(CATEGORIES).map((c) => [c.tab, c.date]));
  const out = [];
  for (const tab of Object.keys(pick)) {
    if (out.length === ids.size) break;
    const { rows } = await readTab(tab).catch(() => ({ rows: [] }));
    for (const r of rows) {
      if (!ids.has(r.ID)) continue;
      const [label, link, batch, verb = "Apply"] = pick[tab](r);
      // Research notes ride along in Eligibility_Batch: only the years go out; "Rolling" isn't a date
      const years = [...new Set(String(batch || "").match(/\b20[2-3]\d\b/g) || [])].join("/");
      const lastDate = dates[tab] && !/rolling|not stated/i.test(r[dates[tab]] || "") ? r[dates[tab]] : "";
      if (link) out.push({ label: label.replace(/\s*\([^)]*\)/g, "").replace(/^ · | · $/g, ""), link, verb, batch: years, lastDate });
    }
  }
  return out;
}

export function buildCommunityMessage(row, openings, permalink) {
  const lines = [`*${String(row.Title || "Today's openings").replace(/\*/g, "")}*`, ""];
  for (const o of openings) {
    lines.push(`• *${o.label}*`);
    if (o.batch) lines.push(`  Batch: ${o.batch}`);
    if (o.lastDate) lines.push(`  Last date: ${o.lastDate}`);
    lines.push(`  ${o.verb || "Apply"}: ${o.link}`, "");
  }
  if (row.ID && !/SAMPLE/.test(row.ID)) lines.push(`All links on our website: ${WEBSITE_URL}/links/${row.ID}`);
  if (permalink) lines.push(`On Instagram: ${permalink}`);
  lines.push("Daily openings: follow @beyond_the.offer", `WhatsApp channel: ${CHANNEL_URL}`, `Invite your friends: ${COMMUNITY_URL}`);
  return lines.join("\n");
}

// The note to the owner after a post: the Graph API can't put a post sticker on a Story, the app
// can in two taps. Goes to WA_NOTIFY_TO (a phone number) or this number's own chat.
export const storyReminder = (permalink) =>
  `New post is live: ${permalink}

Share it to the Story so a tap opens the post: open the link, tap the paper plane, then "Add post to your story".`;

// Sends the post into the community and the channel: the cover image with the links as its
// caption, or text alone. One failing doesn't stop the other; it throws only if every one fails.
// remind: a text for the owner (storyReminder), sent on the same connection.
export async function postToWhatsApp({ text, imageUrl, only, remind }) {
  return withAuthStore(async ({ dir, meta, saveMeta, hasSession }) => {
    if (!hasSession) throw new Error("WhatsApp isn't linked yet: run `node whatsapp.js --login` on the laptop");
    const sock = await connect(dir);
    const send = async (jid) => {
      const content = imageUrl ? { image: { url: imageUrl }, caption: text } : { text };
      return sock.sendMessage(jid, content).catch((e) => {
        if (!imageUrl) throw e;
        console.warn(`WhatsApp image failed for ${jid} (${e.message}); sending the links as text`);
        return sock.sendMessage(jid, { text });
      });
    };
    let targets = [["community", () => announceJid(sock, meta, saveMeta)]];
    if (channelOn() || only === "channel") targets.push(["channel", () => channelJid(sock, meta, saveMeta)]);
    if (only) targets = targets.filter(([where]) => where === only);
    if (!text) targets = [];
    const owner = () => (process.env.WA_NOTIFY_TO ? `${process.env.WA_NOTIFY_TO.replace(/\D/g, "")}@s.whatsapp.net` : sock.user.id.replace(/:\d+@/, "@"));
    if (remind) targets.push(["reminder", owner, remind]);
    const sent = [];
    const failed = [];
    let channelLink = "";
    try {
      for (const [where, findJid, own] of targets) {
        try {
          const jid = await findJid();
          const msg = await (own ? sock.sendMessage(jid, { text: own }) : send(jid));
          sent.push(`${where} ${jid}`);
          if (where === "channel") {
            await settle(3000);
            channelLink = await channelMessageLink(sock, jid, msg?.key?.id).catch(() => "");
          }
        } catch (e) {
          failed.push(`${where}: ${e.message}`);
        }
      }
    } finally {
      await closeSock(sock);
    }
    if (!sent.length) throw new Error(failed.join("; "));
    return { sent, failed, channelLink };
  });
}
