// Content staging table (#6431): rules and preview for the table that says which archive assets
// (story ids, photo ids) are used in each social post and each piece of website content.
// Read-only: nothing here publishes, sends or writes to a database.
import fs from "node:fs";
import path from "node:path";

export const STATUSES = ["draft", "staged", "approved", "published"];
export const SOCIAL_CHANNELS = ["social:x", "social:facebook", "social:instagram", "social:pinterest"];
export const WEBSITE_CHANNELS = [
  "website:club_home.lead-story",
  "website:club_home.story-rail",
  "website:club_home.media-feature",
  "website:club_home.archive-spotlight",
  "website:library",
];
export const CHANNELS = [...SOCIAL_CHANNELS, ...WEBSITE_CHANNELS];
const LEAD_MS = 24 * 3600 * 1000;

export function loadJson(file) {
  return JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
}

export function loadContext(root = ".") {
  const r = (f) => loadJson(path.join(root, f));
  return {
    table: r("data/content-plan/staging-table.json"),
    plan: r("data/content-plan/id-plan.json"),
    queue: r("data/social-post-queue.json"),
    pool: r("data/photo-pool-2027.json"),
  };
}

/** Start of the publish day in New York (10:00 is the posting time used by the queue). */
function publishInstant(row, queuePost) {
  if (queuePost?.publish_at) return new Date(queuePost.publish_at);
  return new Date(`${row.publish_date}T10:00:00-05:00`);
}

export function validateStagingTable({ table, plan, queue, pool }, now = new Date()) {
  const errors = [];
  const err = (row, msg) => errors.push(`${row?.row_id ?? "(table)"}: ${msg}`);
  const stories = new Map(plan.stories.map((s) => [s.story_id, s]));
  const posts = new Map(queue.posts.map((p) => [p.id, p]));
  const okPhotos = new Set([
    ...pool.photo_ids,
    ...queue.rights_cleared_photo_ids,
    ...(plan.photo_links ?? []).flatMap((l) => l.photo_ids),
  ]);
  const held = new Set(queue.held_photo_ids ?? []);
  const seen = new Set();

  if (table.lead_hours !== 24) err(null, "lead_hours must be 24");
  for (const row of table.rows) {
    if (!row.row_id || seen.has(row.row_id)) err(row, "row_id missing or duplicated");
    seen.add(row.row_id);
    if (!CHANNELS.includes(row.channel)) err(row, `unknown channel ${row.channel}`);
    if (!STATUSES.includes(row.status)) err(row, `unknown status ${row.status}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.publish_date ?? "")) err(row, "publish_date must be YYYY-MM-DD");

    const story = row.story_id == null ? null : stories.get(row.story_id);
    if (row.story_id != null && !story) err(row, `story_id ${row.story_id} is not in the id plan`);
    const photoIds = row.photo_ids ?? [];
    for (const id of photoIds) {
      if (!okPhotos.has(id)) err(row, `photo ${id} is not in the 2027 pool, the cleared list or a planned link`);
      if (held.has(id)) err(row, `photo ${id} is held`);
    }
    if (row.story_id == null && photoIds.length === 0 && !row.post_id) err(row, "row names no story, photo or queue post");

    const isSocial = row.channel?.startsWith("social:");
    let queuePost = null;
    if (isSocial) {
      queuePost = posts.get(row.post_id);
      if (!queuePost) err(row, `social rows need a post_id in data/social-post-queue.json (got ${row.post_id})`);
      else {
        if (!queuePost.platforms.includes(row.channel.slice(7))) err(row, `queue post is not planned for ${row.channel}`);
        if (photoIds.length !== 1 || photoIds[0] !== queuePost.photo_id) err(row, `social photo must equal the queue photo_id ${queuePost.photo_id}`);
        if (!row.publish_date || queuePost.id.slice(0, 10) !== row.publish_date) err(row, "publish_date must match the queue post date");
      }
      if (story && story.channels.social === "website_only_no_social") err(row, `story ${story.story_id} is Website Only and cannot go to social`);
    }

    // 24-hour lead and approval rules. The lead is judged from when the row was staged, so a row
    // staged in time stays valid as its date arrives; a row cannot be staged late and back-dated.
    if (row.status === "staged" || row.status === "approved") {
      const when = publishInstant(row, queuePost);
      const stagedAt = row.staged_at ? new Date(row.staged_at) : null;
      if (!stagedAt || Number.isNaN(stagedAt.getTime())) err(row, "staged and approved rows need staged_at");
      else {
        if (when.getTime() - stagedAt.getTime() < LEAD_MS) err(row, "staged_at must be at least 24 hours before publish time");
        if (stagedAt.getTime() > now.getTime()) err(row, "staged_at is in the future");
      }
      if (story && story.status !== "published") err(row, `story ${story.story_id} is ${story.status}; only a published story may be staged`);
    }
    if (row.status === "approved" && !row.approved_by) err(row, "approved rows need approved_by");
    if (row.status === "draft" && row.approved_by) err(row, "a draft row cannot carry approved_by");
  }
  return errors;
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function storyText(story, root) {
  if (!story) return null;
  try {
    if (story.source.startsWith("data/stories/")) {
      const b = loadJson(path.join(root, story.source));
      const s = b.stories.find((x) => x.tag === story.tag);
      return s ? { title: s.title, text: s.text, credit: s.credit_line } : null;
    }
    if (story.source.startsWith("seed/")) {
      const b = loadJson(path.join(root, story.source));
      const rec = b.inventory.map((r) => r.record ?? r).find((x) => (x.tag ?? x.slug) === story.tag);
      return rec ? { title: rec.title, text: rec.text, credit: rec.credit_line } : null;
    }
  } catch {
    /* fall through */
  }
  return null;
}

/** Static HTML preview of the rows for one publish date. */
export function buildPreview(ctx, date, { root = ".", now = new Date() } = {}) {
  const errors = validateStagingTable(ctx, now);
  const posts = new Map(ctx.queue.posts.map((p) => [p.id, p]));
  const stories = new Map(ctx.plan.stories.map((s) => [s.story_id, s]));
  const rows = ctx.table.rows.filter((r) => r.publish_date === date);
  const cards = rows.map((row) => {
    const post = row.post_id ? posts.get(row.post_id) : null;
    const story = row.story_id != null ? stories.get(row.story_id) : null;
    const st = storyText(story, root);
    const warn = errors.filter((e) => e.startsWith(`${row.row_id}:`));
    const photos = (row.photo_ids ?? []).map((id) => `photo ${id}`).join(", ") || "no photo";
    return `<article><h2>${esc(row.channel)} <small>${esc(row.status)} · ${esc(row.row_id)}</small></h2>
${post ? `<p class="t">${esc(post.text).replace(/\n/g, "<br>")}</p><p class="m">Alt text: ${esc(post.alt_text)}</p>` : ""}
${st ? `<h3>${esc(st.title)}</h3><p class="t">${esc(st.text)}</p><p class="m">${esc(st.credit)}</p>` : story ? `<p class="m">Story ${story.story_id}: ${esc(story.tag)} (text not found locally)</p>` : ""}
<p class="m">${esc(photos)}${row.post_id && row.channel.startsWith("social:") ? ` · image route /api/social/image/${esc(row.post_id)}` : ""}</p>
${row.pairing_note ? `<p class="m">Pairing: ${esc(row.pairing_note)}</p>` : ""}
${warn.map((w) => `<p class="w">${esc(w)}</p>`).join("")}</article>`;
  });
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Preview ${esc(date)}</title>
<style>body{font:15px/1.5 system-ui;max-width:760px;margin:24px auto;padding:0 12px}.b{background:#fde8e6;border:1px solid #b3382c;padding:8px 12px;border-radius:6px}article{border:1px solid #bbb;border-radius:8px;padding:8px 14px;margin:14px 0}small{font-weight:400;color:#555}.m{color:#555;font-size:13px}.w{color:#b3382c;font-weight:600}</style></head><body>
<p class="b">PREVIEW ${esc(date)}: nothing here is published or sent. ${rows.length} row(s), ${errors.length} rule warning(s) in the table.</p>
${cards.join("\n") || "<p>No rows for this date.</p>"}</body></html>`;
}
