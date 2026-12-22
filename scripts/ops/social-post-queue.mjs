#!/usr/bin/env node
/**
 * social-post-queue.mjs (#5155, design #5143)
 *
 * Validates the reviewed social post queue and reports which posts are due.
 * Read-only: it never posts, never calls a platform, and needs no secret.
 *
 * Usage: node scripts/ops/social-post-queue.mjs [--now <ISO time>] [--posted <id,id>] [--queue <file>]
 */

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PLATFORMS = ['x', 'facebook', 'instagram', 'pinterest'];
export const X_LIMIT = 280;
export const DEFAULT_QUEUE = 'data/social-post-queue.json';
export const DEFAULT_CALENDAR = 'data/social-messaging-calendar.json';
export const DEFAULT_SCHEDULE_DRAFT = 'data/social-2027-schedule-draft.json';

/**
 * Interim social exclusion list (#5865 / #5774 F4). Not master permit/deny (#5786).
 * Does not read D1. Records Product Authority's Eig website-only decision only.
 */
export function excludedSourceTerms(queue) {
  return Array.isArray(queue?.social_excluded_source_terms)
    ? queue.social_excluded_source_terms.filter((t) => typeof t === 'string' && t.trim())
    : [];
}

/**
 * Case-insensitive contains match for an excluded term.
 * Gehrig's July 4, 1939 farewell speech uses "luckiest man on the ... earth" — that is not
 * Jonathan Eig's book *Luckiest Man* and must not trip the interim Eig guard (#5865).
 */
export function haystackHitsExcludedTerm(haystack, term) {
  if (typeof haystack !== 'string' || typeof term !== 'string' || !term.trim()) return false;
  const hay = haystack.toLowerCase();
  const t = term.toLowerCase().trim();
  if (!hay.includes(t)) return false;
  if (t === 'luckiest man') {
    // Farewell-speech phrasing (with or without "the" / "face of the").
    if (/luckiest man on (the )?(face of the )?earth/i.test(haystack)) return false;
    if (/considered himself the luckiest man/i.test(haystack)) return false;
  }
  return true;
}

/** First excluded term found in text/topic/sources fields, or null. */
export function findExcludedTermInPost(post, queue) {
  const fields = [post?.text, post?.topic, post?.sources].filter((v) => typeof v === 'string');
  for (const term of excludedSourceTerms(queue)) {
    for (const field of fields) {
      if (haystackHitsExcludedTerm(field, term)) return term;
    }
  }
  return null;
}

/**
 * The footer a post must end with, and whether it is the text-only kind (Product Authority, 2026-12-20, #6182).
 * Posts already drafted keep the URL footer (footer_required). From footer_text_only_from, a post must end with
 * footer_text_only and may contain no URL, because Facebook penalizes posts with external links.
 */
export function footerRuleFor(queue, publishAt) {
  const from = Date.parse(queue?.footer_text_only_from ?? '');
  const at = Date.parse(publishAt ?? '');
  if (typeof queue?.footer_text_only === 'string' && queue.footer_text_only.trim() && !Number.isNaN(from) && !Number.isNaN(at) && at >= from) {
    return { footer: queue.footer_text_only, textOnly: true };
  }
  return { footer: queue?.footer_required, textOnly: false };
}

/** A web address with a scheme or www; the bare site name in the text-only footer is allowed. */
const URL_PATTERN = /\bhttps?:\/\/|\bwww\./i;
export function hasUrl(text) {
  return URL_PATTERN.test(String(text ?? ''));
}

/** Problems with the queue itself (photo lists, footer, lateness). */
export function validateQueueShape(queue) {
  const problems = [];
  if (!queue || typeof queue !== 'object') return ['queue is not an object'];
  if (!Array.isArray(queue.posts)) problems.push('posts must be an array');
  if (!Array.isArray(queue.rights_cleared_photo_ids) || queue.rights_cleared_photo_ids.length === 0) {
    problems.push('rights_cleared_photo_ids must be a non-empty array');
  }
  if (!(Number(queue.lateness_hours) > 0)) problems.push('lateness_hours must be a positive number');
  if (queue.automation_starts_at !== undefined && Number.isNaN(Date.parse(queue.automation_starts_at))) {
    problems.push('automation_starts_at must be an ISO time with an offset');
  }
  if (typeof queue.footer_required !== 'string' || !queue.footer_required.trim()) {
    problems.push('footer_required must be set');
  }
  if (queue.footer_text_only !== undefined || queue.footer_text_only_from !== undefined) {
    if (typeof queue.footer_text_only !== 'string' || !queue.footer_text_only.trim()) problems.push('footer_text_only must be a non-empty string when set');
    else if (hasUrl(queue.footer_text_only)) problems.push('footer_text_only must not contain a URL');
    if (Number.isNaN(Date.parse(queue.footer_text_only_from ?? ''))) problems.push('footer_text_only_from must be an ISO time with an offset when footer_text_only is set');
  }
  if (queue.announcement_dates !== undefined && (!Array.isArray(queue.announcement_dates) || queue.announcement_dates.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(String(d))))) {
    problems.push('announcement_dates must be an array of YYYY-MM-DD dates when set');
  }
  if (queue.social_excluded_source_terms !== undefined && !Array.isArray(queue.social_excluded_source_terms)) {
    problems.push('social_excluded_source_terms must be an array of strings when set');
  }
  return problems;
}

// Product Authority, 2026-12-18 (#6182), amended 2026-12-21 (#6259): social text is Lou Gehrig related, with LGFC
// announcements on planned dates as the exception. Technical information about how the site is built, hosted,
// secured or administered is never allowed, because it would invite attacks on the site.
export const WEBSITE_INFO_GUARD_FROM = '2026-12-19T00:00:00-05:00';
/** Never allowed on any date: how the site is built, hosted, secured or administered. */
const TECHNICAL_INFO_PATTERNS = [
  /\b(?:cloudflare|next\.?js|react\.?js|typescript|javascript|github|backblaze|zapier|sqlite|d1 database|database|source code|codebase)\b/i,
  /\b(?:api|apis|endpoints?|servers?|serverless|hosting|firewall|encrypt\w*|password|passkeys?|tokens?|credentials?|2fa|two-factor)\b/i,
  /\b(?:vulnerabilit\w*|exploit\w*|rate limit\w*|admin (?:panel|screen|page)|deploy\w*|outage|downtime)\b/i,
];
/** Club-feature wording: allowed only on an announcement date (queue.announcement_dates). */
const WEBSITE_INFO_PATTERNS = [
  /^\s*website\b/i,
  /\bWCAG\b/i,
  /\baccessibility (statement|page)\b/i,
  /\bsign(?:s|ed)?[- ]?in\b/i,
  /\blog(?:s|ged)?[- ]?in\b/i,
  /\b(?:contact|about|search|store|ask a question)\b[^.\n]{0,20}\b(?:page|form)\b/i,
  /\bon the (?:about|contact|faq) page\b/i,
  /\bmember (?:library|area|submissions?)\b/i,
];
/** First technical-information pattern found in a post's topic or text, or null. Never allowed. */
export function technicalInfoHit(post) {
  const hay = [String(post?.topic ?? ''), String(post?.text ?? '')];
  for (const re of TECHNICAL_INFO_PATTERNS) if (hay.some((h) => re.test(h))) return String(re);
  return null;
}
/** True when the post's New York date is one of the queue's planned announcement dates. */
export function isAnnouncementDate(queue, post) {
  const date = String(post?.publish_at ?? '').slice(0, 10);
  return Array.isArray(queue?.announcement_dates) && queue.announcement_dates.includes(date);
}
/** First club-feature pattern found in a post's topic or text, or null. Allowed on an announcement date. */
export function websiteInfoHit(post) {
  const hay = [String(post?.topic ?? ''), String(post?.text ?? '')];
  for (const re of WEBSITE_INFO_PATTERNS) if (hay.some((h) => re.test(h))) return String(re);
  return null;
}

/** Problems with one post. Pure; returns an array of messages (empty means valid). */
export function validatePost(post, queue) {
  const problems = [];
  const id = post?.id ?? '(no id)';
  const add = (msg) => problems.push(`${id}: ${msg}`);
  if (!post?.id || typeof post.id !== 'string') add('id is required');
  if (!post || Number.isNaN(Date.parse(post.publish_at))) add('publish_at must be an ISO time with an offset');
  else if (!/(Z|[+-]\d{2}:\d{2})$/.test(post.publish_at)) add('publish_at needs a UTC offset');
  if (typeof post?.text !== 'string' || !post.text.trim()) add('text is required');
  else {
    if (post.text.length > X_LIMIT) add(`text is ${post.text.length} characters, over ${X_LIMIT}`);
    const rule = footerRuleFor(queue, post?.publish_at);
    // Before the cutoff either footer is accepted: drafted posts keep the URL footer, new posts may use the text-only one (#6182).
    const usesTextOnly = rule.textOnly || (typeof queue.footer_text_only === 'string' && queue.footer_text_only.trim() && post.text.endsWith(queue.footer_text_only));
    if (rule.footer && !usesTextOnly && !post.text.endsWith(rule.footer)) add('text does not end with the required footer');
    if (rule.textOnly && !post.text.endsWith(rule.footer)) add('text does not end with the required text-only footer');
    if (usesTextOnly && post?.status === 'approved' && hasUrl(post.text)) add('text contains a URL; a text-only post names the site in words (Facebook penalizes external links, #6182)');
  }
  if (typeof post?.alt_text !== 'string' || !post.alt_text.trim()) add('alt_text is required');
  const cleared = new Set(queue.rights_cleared_photo_ids ?? []);
  const held = new Set(queue.held_photo_ids ?? []);
  if (held.has(post?.photo_id)) add(`photo ${post.photo_id} is held`);
  else if (!cleared.has(post?.photo_id)) add(`photo ${post?.photo_id} is not on the rights-cleared list`);
  if (!Array.isArray(post?.platforms) || post.platforms.length === 0) add('platforms is required');
  else for (const p of post.platforms) if (!PLATFORMS.includes(p)) add(`unknown platform ${p}`);
  if (typeof post?.sources !== 'string' || !post.sources.trim()) add('sources is required');
  if (!['approved', 'draft', 'skipped'].includes(post?.status)) add('status must be approved, draft or skipped');
  // Content guard (#6182, amended #6259): from 2026-12-19 an approved post is Gehrig related, never gives technical
  // information about the site, and gives club-feature information only on a planned announcement date.
  if (post?.status === 'approved' && Date.parse(post.publish_at) >= Date.parse(WEBSITE_INFO_GUARD_FROM)) {
    const technical = technicalInfoHit(post);
    if (technical) add(`gives technical information about the site (${technical}); never allowed (#6259)`);
    const hit = isAnnouncementDate(queue, post) ? null : websiteInfoHit(post);
    if (hit) add(`gives website information (${hit}); social text must be Lou Gehrig related unless it is an LGFC announcement on a planned date (#6259)`);
  }
  // Interim Eig website-only guard (#5865). Replaced later by master decideUse (#5786).
  const excluded = findExcludedTermInPost(post, queue);
  if (excluded) add(`excluded source term "${excluded}" (website only)`);
  return problems;
}

/**
 * Validate 2027 schedule draft rows (#5865 / #5775). Pure; does not write.
 * Rejects platform outside channel_eligibility, or content_title / content_source_id
 * hitting social_excluded_source_terms from the queue config.
 */
export function validateScheduleDraft(schedule, queue) {
  const problems = [];
  if (!schedule || typeof schedule !== 'object') return ['schedule draft is not an object'];
  if (!Array.isArray(schedule.rows)) return ['schedule draft rows must be an array'];
  const terms = excludedSourceTerms(queue);
  for (let i = 0; i < schedule.rows.length; i++) {
    const row = schedule.rows[i];
    const label = row?.content_source_id || row?.date || `row[${i}]`;
    const add = (msg) => problems.push(`${label}: ${msg}`);
    const platform = row?.platform;
    const eligibility = row?.channel_eligibility;
    if (typeof platform !== 'string' || !platform.trim()) add('platform is required');
    else if (!Array.isArray(eligibility)) add('channel_eligibility must be an array');
    else if (!eligibility.map((x) => String(x).toLowerCase()).includes(platform.toLowerCase())) {
      add(`platform ${platform} is outside channel_eligibility`);
    }
    for (const term of terms) {
      if (haystackHitsExcludedTerm(row?.content_title ?? '', term)
        || haystackHitsExcludedTerm(row?.content_source_id ?? '', term)) {
        add(`excluded source term "${term}" (website only)`);
        break;
      }
    }
  }
  return problems;
}

/**
 * Whole-queue problems: shape, each post, duplicate ids, a photo reused too soon, and Instagram
 * posts whose photo is outside Instagram's 4:5 to 1.91:1 limits (instagram_ok_photo_ids, #5173).
 * A photo may repeat (Product Authority, 2026-11-12) but not within photo_reuse_min_gap_days of its
 * last use, so the five cleared photos can rotate.
 */
export function validateQueue(queue) {
  const problems = validateQueueShape(queue);
  if (problems.length > 0 || !Array.isArray(queue.posts)) return problems;
  const ids = new Set();
  const gapDays = Number(queue.photo_reuse_min_gap_days ?? 0);
  // From photo_reuse_gap_from_date (Product Authority, 2026-12-22, #6294) a photo may not repeat within
  // photo_reuse_gap_days_after (90 days; one year is the aim); earlier posts keep the older, shorter gap.
  const gapFrom = queue.photo_reuse_gap_from_date ? Date.parse(`${queue.photo_reuse_gap_from_date}T00:00:00-05:00`) : null;
  const gapAfterDays = Number(queue.photo_reuse_gap_days_after ?? gapDays);
  const instagramOk = new Set(queue.instagram_ok_photo_ids ?? []);
  const lastUse = new Map();
  const ordered = [...queue.posts].sort((a, b) => Date.parse(a.publish_at) - Date.parse(b.publish_at));
  for (const post of queue.posts) {
    problems.push(...validatePost(post, queue));
    if (ids.has(post.id)) problems.push(`${post.id}: duplicate id`);
    ids.add(post.id);
  }
  for (const post of ordered) {
    const at = Date.parse(post.publish_at);
    const previous = lastUse.get(post.photo_id);
    const needed = gapFrom !== null && at >= gapFrom ? gapAfterDays : gapDays;
    if (previous !== undefined && (at - previous) / 86_400_000 < needed) {
      problems.push(`${post.id}: photo ${post.photo_id} is used again within ${needed} days`);
    }
    lastUse.set(post.photo_id, at);
    // With instagram_padding, every cleared photo gets a padded Instagram variant (#5196), so no photo is left off.
    if (!queue.instagram_padding && queue.instagram_ok_photo_ids && post.platforms?.includes('instagram') && !instagramOk.has(post.photo_id)) {
      problems.push(`${post.id}: photo ${post.photo_id} is outside Instagram's aspect-ratio limits; leave instagram off this post`);
    }
  }
  return problems;
}

/** The calendar phase for a New York calendar date (YYYY-MM-DD), or null. */
export function phaseForDate(calendar, date) {
  return (calendar?.phases ?? []).find((ph) => date >= ph.from && date <= ph.through) ?? null;
}

/** Messaging problems: each approved post at or after enforce_from must fit its phase (#5173). */
export function validateMessaging(queue, calendar) {
  const problems = [];
  if (!calendar) return problems;
  const from = calendar.enforce_from ?? '0000-00-00';
  for (const post of queue.posts ?? []) {
    if (post.status !== 'approved') continue;
    const date = String(post.publish_at).slice(0, 10);
    if (date < from) continue;
    const phase = phaseForDate(calendar, date);
    if (!phase) {
      problems.push(`${post.id}: no messaging phase covers ${date}`);
      continue;
    }
    for (const needle of phase.must_match ?? []) {
      // A needle may list alternatives with "|" (the text-only footer names the site, not "website", #6182).
      const text = post.text.toLowerCase();
      if (!needle.split('|').some((alt) => text.includes(alt.toLowerCase()))) problems.push(`${post.id}: phase ${phase.id} needs "${needle}" in the text`);
    }
    for (const needle of phase.must_not_match ?? []) {
      if (post.text.toLowerCase().includes(needle.toLowerCase())) problems.push(`${post.id}: phase ${phase.id} must not mention "${needle}"`);
    }
  }
  return problems;
}

/**
 * Days and slots in [fromDate, throughDate] with no approved post. A missing slot is how the queue
 * runs dry, which is the main way a daily post gets missed.
 */
export function findCoverageGaps(queue, calendar, fromDate, throughDate) {
  const have = new Set(
    (queue.posts ?? []).filter((p) => p.status === 'approved').map((p) => String(p.publish_at).slice(0, 16)),
  );
  const gaps = [];
  for (let t = Date.parse(`${fromDate}T12:00:00Z`); t <= Date.parse(`${throughDate}T12:00:00Z`); t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    const phase = phaseForDate(calendar, date);
    if (!phase) continue;
    for (const slot of phase.slots ?? ['10:00']) {
      if (!have.has(`${date}T${slot}`)) gaps.push(`${date} ${slot}`);
    }
  }
  return gaps;
}

/**
 * Classifies approved posts at `now`:
 * - due: publish_at has arrived and is within lateness_hours
 * - late: past the window, so skipped (never sent a day late)
 * - upcoming: not yet time
 * Posts already recorded as posted are left out.
 */
export function classifyPosts(queue, now, postedIds = []) {
  const posted = new Set(postedIds);
  const windowMs = Number(queue.lateness_hours) * 3_600_000;
  const out = { due: [], late: [], upcoming: [] };
  for (const post of queue.posts) {
    if (post.status !== 'approved' || posted.has(post.id)) continue;
    const at = Date.parse(post.publish_at);
    if (now < at) out.upcoming.push(post);
    else if (now - at <= windowMs) out.due.push(post);
    else out.late.push(post);
  }
  return out;
}

export function formatReport(result, now) {
  const line = (p) => `  - ${p.id} (${p.publish_at}) photo ${p.photo_id} -> ${p.platforms.join(', ')}`;
  const parts = [`Dry run at ${new Date(now).toISOString()} (nothing is posted)`];
  parts.push(`Due now (${result.due.length}):`, ...result.due.map(line));
  parts.push(`Late, would be skipped (${result.late.length}):`, ...result.late.map(line));
  parts.push(`Upcoming (${result.upcoming.length}):`, ...result.upcoming.map(line));
  return parts.join('\n');
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

export function main() {
  const queue = JSON.parse(readFileSync(arg('--queue') ?? DEFAULT_QUEUE, 'utf8'));
  const calendar = JSON.parse(readFileSync(arg('--calendar') ?? DEFAULT_CALENDAR, 'utf8'));
  const problems = [...validateQueue(queue), ...validateMessaging(queue, calendar)];
  if (problems.length > 0) {
    console.error(`Queue is invalid (${problems.length}):\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  const now = arg('--now') ? Date.parse(arg('--now')) : Date.now();
  if (Number.isNaN(now)) {
    console.error('--now must be an ISO time');
    process.exit(1);
  }
  const posted = (arg('--posted') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  console.log(formatReport(classifyPosts(queue, now, posted), now));
  const today = new Date(now).toISOString().slice(0, 10);
  const horizon = new Date(now + 14 * 86_400_000).toISOString().slice(0, 10);
  const gaps = findCoverageGaps(queue, calendar, today, horizon);
  console.log(gaps.length ? `Queue gaps in the next 14 days (${gaps.length}): ${gaps.join(', ')}` : 'No queue gaps in the next 14 days.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
