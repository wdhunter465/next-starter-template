#!/usr/bin/env node
/**
 * social-reel-queue.mjs (#5603, plan #5602)
 *
 * Validates the reviewed Thursday reel queue and reports which reels are due or due to be rendered.
 * A reel is 10 distinct rights-cleared photos in play order, a caption and a time. The checks mirror the
 * post queue's (social-post-queue.mjs): the photo must be on the post queue's rights_cleared_photo_ids and
 * not held, and the caption must end with the same required footer. Read-only: it never posts, never renders
 * and needs no secret.
 *
 * Usage: node scripts/ops/social-reel-queue.mjs [--now <ISO time>] [--reels <file>] [--posts <file>]
 */

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { X_LIMIT, footerRuleFor, hasUrl } from './social-post-queue.mjs';

export const REEL_PLATFORMS = ['facebook', 'instagram', 'x'];
export const REEL_PHOTO_COUNT = 10;
export const REEL_STATUSES = ['draft', 'approved'];
export const PHOTO_POST_MODES = ['also', 'replace'];
export const DEFAULT_REEL_QUEUE = 'data/social-reel-queue.json';
export const DEFAULT_POST_QUEUE = 'data/social-post-queue.json';
export const MIN_SECONDS_PER_PHOTO = 2;
export const MAX_SECONDS_PER_PHOTO = 5;

const NY = 'America/New_York';

/** The New York weekday, date, hour and minute of an instant. */
export function newYorkParts(ms) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: NY, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { weekday: p.weekday, date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
}

/** Problems with one reel. Pure; returns an array of messages (empty means valid). */
export function validateReel(reel, postQueue) {
  const problems = [];
  const id = reel?.id ?? '(no id)';
  const add = (msg) => problems.push(`${id}: ${msg}`);
  if (!reel || typeof reel !== 'object') return ['(no id): reel must be an object'];

  const at = Date.parse(reel.publish_at);
  const idMatch = typeof reel.id === 'string' ? /^(\d{4}-\d{2}-\d{2})-reel$/.exec(reel.id) : null;
  if (!idMatch) add('id must look like YYYY-MM-DD-reel');
  if (Number.isNaN(at) || !/(Z|[+-]\d{2}:\d{2})$/.test(String(reel.publish_at))) {
    add('publish_at must be an ISO time with a UTC offset');
  } else {
    const ny = newYorkParts(at);
    if (ny.weekday !== 'Thu') add(`publish_at is a ${ny.weekday} in New York; reels go out on Thursdays`);
    if (ny.hour !== 10 || ny.minute !== 0) add('publish_at must be 10:00 America/New_York');
    if (idMatch && idMatch[1] !== ny.date) add(`id date ${idMatch[1]} does not match publish_at date ${ny.date}`);
  }

  if (typeof reel.theme !== 'string' || !reel.theme.trim()) add('theme is required');
  if (typeof reel.caption !== 'string' || !reel.caption.trim()) add('caption is required');
  else {
    const rule = footerRuleFor(postQueue, reel.publish_at);
    if (rule.footer && !reel.caption.endsWith(rule.footer)) add(rule.textOnly ? 'caption does not end with the required text-only footer' : 'caption does not end with the required footer');
    if (rule.textOnly && hasUrl(reel.caption)) add('caption contains a URL; from the text-only date a reel names the site in words (#6182)');
    if (Array.isArray(reel.platforms) && reel.platforms.includes('x') && reel.caption.length > X_LIMIT) {
      add(`caption is ${reel.caption.length} characters, over ${X_LIMIT} (X is a listed platform)`);
    }
  }

  const photos = reel.photo_ids;
  if (!Array.isArray(photos) || photos.length !== REEL_PHOTO_COUNT) {
    add(`photo_ids must list exactly ${REEL_PHOTO_COUNT} photos (found ${Array.isArray(photos) ? photos.length : 'none'})`);
  } else {
    const seen = new Set();
    const cleared = new Set(postQueue?.rights_cleared_photo_ids ?? []);
    const held = new Set(postQueue?.held_photo_ids ?? []);
    for (const photo of photos) {
      if (!Number.isInteger(photo)) add(`photo id ${JSON.stringify(photo)} must be a whole number`);
      else if (seen.has(photo)) add(`photo ${photo} is repeated; the ${REEL_PHOTO_COUNT} photos must be distinct`);
      seen.add(photo);
      if (held.has(photo)) add(`photo ${photo} is held`);
      else if (Number.isInteger(photo) && !cleared.has(photo)) add(`photo ${photo} is not on the rights-cleared list`);
    }
  }

  const alts = reel.alt_texts;
  if (!Array.isArray(alts) || alts.length !== REEL_PHOTO_COUNT) {
    add(`alt_texts must list exactly ${REEL_PHOTO_COUNT} texts, one per photo (found ${Array.isArray(alts) ? alts.length : 'none'})`);
  } else {
    alts.forEach((alt, i) => {
      if (typeof alt !== 'string' || !alt.trim()) add(`alt_texts[${i}] is required`);
    });
  }

  const secs = reel.seconds_per_photo;
  if (!Number.isInteger(secs) || secs < MIN_SECONDS_PER_PHOTO || secs > MAX_SECONDS_PER_PHOTO) {
    add(`seconds_per_photo must be a whole number from ${MIN_SECONDS_PER_PHOTO} to ${MAX_SECONDS_PER_PHOTO}`);
  }

  if (!Array.isArray(reel.platforms) || reel.platforms.length === 0) add('platforms is required');
  else for (const p of reel.platforms) if (!REEL_PLATFORMS.includes(p)) add(`unknown reel platform ${p}; reels go to ${REEL_PLATFORMS.join(', ')}`);
  if (!PHOTO_POST_MODES.includes(reel.photo_post)) add(`photo_post must be ${PHOTO_POST_MODES.join(' or ')}`);
  if (!REEL_STATUSES.includes(reel.status)) add(`status must be ${REEL_STATUSES.join(' or ')}`);
  return problems;
}

/** Whole-queue problems: shape, each reel, and a repeated id or date. */
export function validateReelQueue(reelQueue, postQueue) {
  if (!reelQueue || typeof reelQueue !== 'object') return ['reel queue is not an object'];
  if (!Array.isArray(reelQueue.reels)) return ['reels must be an array'];
  const problems = [];
  const ids = new Set();
  const dates = new Set();
  for (const reel of reelQueue.reels) {
    problems.push(...validateReel(reel, postQueue));
    if (reel?.id && ids.has(reel.id)) problems.push(`${reel.id}: duplicate reel id`);
    ids.add(reel?.id);
    const date = typeof reel?.id === 'string' ? reel.id.slice(0, 10) : null;
    if (date && dates.has(date)) problems.push(`${reel.id}: two reels on ${date}`);
    if (date) dates.add(date);
  }
  return problems;
}

/** Approved reels whose time has arrived and is not older than latenessHours (the post queue's rule). */
export function selectDueReels(reelQueue, now, latenessHours = 4) {
  const windowMs = Number(latenessHours) * 3_600_000;
  return (reelQueue?.reels ?? []).filter((r) => {
    if (r.status !== 'approved') return false;
    const at = Date.parse(r.publish_at);
    return now >= at && now - at <= windowMs;
  });
}

/** Approved reels to render: due within the next `hours`, or already due and still inside the lateness window. */
export function selectRenderableReels(reelQueue, now, hours = 48, latenessHours = 4) {
  const ahead = Number(hours) * 3_600_000;
  const late = Number(latenessHours) * 3_600_000;
  return (reelQueue?.reels ?? []).filter((r) => {
    if (r.status !== 'approved') return false;
    const at = Date.parse(r.publish_at);
    return at - now <= ahead && now - at <= late;
  });
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? '' : process.argv[i + 1] || '';
}

export function main() {
  const reelQueue = JSON.parse(readFileSync(arg('--reels') || DEFAULT_REEL_QUEUE, 'utf8'));
  const postQueue = JSON.parse(readFileSync(arg('--posts') || DEFAULT_POST_QUEUE, 'utf8'));
  const now = arg('--now') ? Date.parse(arg('--now')) : Date.now();
  const problems = validateReelQueue(reelQueue, postQueue);
  const report = {
    ok: problems.length === 0,
    problems,
    reels: reelQueue.reels?.length ?? 0,
    due: selectDueReels(reelQueue, now, postQueue.lateness_hours).map((r) => r.id),
    renderable: selectRenderableReels(reelQueue, now, 48, postQueue.lateness_hours).map((r) => r.id),
  };
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
