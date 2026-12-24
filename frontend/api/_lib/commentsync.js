// Answers the comments under our published posts that have no reply yet: DM the apply links (follow
// check in followgate.js), then a public reply, and log each one in Comments_Log. The webhook does the
// same within seconds; this catches whatever it missed. Run by automation/comments.js from GitHub
// Actions every minute, never on Vercel: polling a function used up the plan.

import { readTab, appendRow, updateRow, nowInZone } from "./sheets.js";
import { listUserMedia, listMediaComments, permalinkKey, replyToComment } from "./instagram.js";
import { thanksReply, PUBLIC_LINKS_REPLY, COMMENTS_LOG_TAB } from "./replies.js";
import { startCommentDm, prepareCommentsLog, sweepFollowReplies } from "./followgate.js";

export async function syncInstagramComments({ websiteUrl = process.env.WEBSITE_URL || "https://beyondtheoffer.vercel.app" } = {}) {
  const logHeaders = await prepareCommentsLog();
  const [{ rows: queue }, { rows: existingRows }] = await Promise.all([
    readTab("Content_Queue"),
    readTab(COMMENTS_LOG_TAB).catch(() => ({ rows: [] })),
  ]);
  const known = new Set(existingRows.map((row) => row.Comment_ID).filter(Boolean));
  const links = new Set(queue.map((row) => row.IG_Post_Link).filter((link) => /^https?:\/\//.test(link)).map(permalinkKey));
  const media = (await listUserMedia()).data || [];
  const published = media.filter((item) => links.has(permalinkKey(item.permalink)));
  let imported = 0;
  let replied = 0;

  for (const post of published) {
    const comments = (await listMediaComments(post.id)).data || [];
    for (const comment of comments) {
      if (comment.from?.id === process.env.IG_USER_ID || comment.username === "beyond_the.offer") {
        continue;
      }
      const replies = comment.replies?.data || [];
      const existing = existingRows.find((row) => row.Comment_ID === comment.id);
      const alreadyReplied = replies.some((reply) => reply.from?.id === process.env.IG_USER_ID);
      // The webhook answers within seconds; give it 45 so the two never answer the same comment.
      // By then its reply shows up under the comment and this skips it.
      const webhookFirst = Date.now() - Date.parse(comment.timestamp) < 45000;
      if (existing?.Reply_Text || alreadyReplied || webhookFirst) {
        known.add(comment.id);
        continue;
      }

      const queueRow = queue.find((row) => permalinkKey(row.IG_Post_Link) === permalinkKey(post.permalink));
      const ids = new Set((queueRow?.Item_IDs || "").split(/[,\s]+/).filter(Boolean));
      const tabs = [
        ["Tech_Jobs", (row) => [`${row.Role}, ${row.Company}`, row.Apply_Link]],
        ["Govt_Jobs", (row) => [`${row.Post_Exam}, ${row.Organisation}`, row.Official_Link || row.Notification_Link]],
        ["Hackathons_Quizzes", (row) => [row.Name, row.Link]],
        ["Tech_News", (row) => [row.Headline, row.Link]],
      ];
      const items = [];
      for (const [tab, pick] of tabs) {
        if (items.length === ids.size) break;
        const { rows } = await readTab(tab).catch(() => ({ rows: [] }));
        for (const row of rows) {
          if (ids.has(row.ID)) {
            const [label, link] = pick(row);
            items.push({ label, link });
          }
        }
      }

      // Same as the webhook: DM first (follow check, _lib/followgate.js), then a public reply
      // that points to the DM, or is a plain thank-you when the DM couldn't be sent
      const dm = await startCommentDm({ commentId: comment.id, items, websiteUrl, postId: queueRow?.ID });
      if (dm.duplicate) continue; // the webhook is answering this one
      const publicReply = dm.ok ? PUBLIC_LINKS_REPLY : thanksReply(comment.id);
      let replyText = "";
      let status = "received";
      try {
        await replyToComment(comment.id, publicReply);
        replyText = dm.ok ? publicReply : `${publicReply} (DM failed: ${dm.error})`;
        status = dm.ok ? dm.status : "partial";
        replied += 1;
      } catch (error) {
        replyText = `Public reply failed: ${error.message.slice(0, 300)}`;
        status = dm.ok ? dm.status : "error";
      }

      const rowData = {
        Time_IST: comment.timestamp ? new Date(comment.timestamp).toISOString().slice(0, 16).replace("T", " ") : nowInZone().date,
        Comment_ID: comment.id,
        Media_ID: post.id,
        Username: comment.username || comment.from?.username || "",
        Text: (comment.text || "").slice(0, 500),
        Action: "links",
        Reply_Text: replyText.slice(0, 500),
        Status: status,
        IG_Scoped_ID: dm.recipientId,
        Post_ID: queueRow?.ID || "",
      };

      if (existing?._row) {
        await updateRow(COMMENTS_LOG_TAB, logHeaders, existing._row, rowData, { raw: true });
      } else {
        await appendRow(COMMENTS_LOG_TAB, logHeaders, rowData);
      }
      known.add(comment.id);
      imported += 1;
    }
  }

  // DONE replies the webhook never received
  const follow = await sweepFollowReplies({ websiteUrl }).catch((err) => ({ errors: [err.message.slice(0, 200)] }));
  return { imported, replied, posts: published.length, follow };
}
