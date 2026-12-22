#!/usr/bin/env node
/**
 * social-post-heartbeat.mjs (#5159, design #5143; hand-off presence #5704)
 *
 * Runs after the posting window. For each approved queue post dated today (New York time) that
 * automation owns, it checks what this repository can see:
 *   - X: the ledger holds a 'posted' row
 *   - Facebook: the ledger holds a 'posted' row (sent through Buffer, #6292)
 *   - Instagram: the ledger holds a 'handed_off' or 'posted' row (hand-off Issue opened)
 *   - its image address returns an image
 * The Zapier Zaps for Facebook, Instagram and Pinterest cannot be read from here, so Meta delivery
 * within 30 minutes stays "handed off, not verified" (#5197). A missing hand-off ledger row is the
 * same-morning signal that social-post Issues were never created (2026-12-03 / #5704).
 * Any problem exits 1 so the workflow opens one Operations Issue.
 *
 * Env: SCHEDULED_CONTENT_BRIDGE_TOKEN, BASE_URL (default the live site), NOW (ISO, tests only),
 *      HEARTBEAT_AFTER_HOUR (New York hour, default 12)
 */

import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DEFAULT_QUEUE, validateQueue } from './social-post-queue.mjs';
import { DEFAULT_REEL_QUEUE, validateReelQueue } from './social-reel-queue.mjs';

const LIVE_BASE_URL = 'https://www.lougehrigfanclub.com';

/** Calendar date and hour of an instant in America/New_York. */
export function newYorkParts(ms) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) % 24 };
}

/** Posts that automation owns and that are dated today in New York. */
export function postsDueToday(queue, now) {
  const start = queue.automation_starts_at ? Date.parse(queue.automation_starts_at) : 0;
  const today = newYorkParts(now).date;
  return queue.posts.filter(
    (p) => p.status === 'approved' && Date.parse(p.publish_at) >= start && newYorkParts(Date.parse(p.publish_at)).date === today,
  );
}

export function reelsDueToday(reelQueue, queue, now) {
  const start = queue.automation_starts_at ? Date.parse(queue.automation_starts_at) : 0;
  const today = newYorkParts(now).date;
  return (reelQueue?.reels ?? []).filter(
    (r) => r.status === 'approved' && Date.parse(r.publish_at) >= start && newYorkParts(Date.parse(r.publish_at)).date === today,
  );
}

export function loadReelQueue(deps = {}) {
  if (deps.reelQueue !== undefined) return deps.reelQueue;
  return existsSync(DEFAULT_REEL_QUEUE) ? JSON.parse(readFileSync(DEFAULT_REEL_QUEUE, 'utf8')) : { reels: [] };
}

const deliveredStatuses = new Set(['posted', 'handed_off']);
/** Zapier hand-off platforms: ledger `handed_off` means the social-post Issue was opened (#5173). */
export const HAND_OFF_PLATFORMS = ['instagram'];
/** Buffer-sent like X: the ledger must hold a 'posted' row (Facebook moved from Zapier to Buffer, #6292). */
export const BUFFER_PLATFORMS = ['facebook'];
const platformName = (platform) => (platform === 'x' ? 'X' : platform);
const postDate = (post) => newYorkParts(Date.parse(post.publish_at)).date;

function ledgerHasDelivered(rows, platform) {
  return (rows ?? []).some((r) => r.platform === platform && deliveredStatuses.has(r.status));
}

function missingHandOffProblem(id, platform, rows) {
  const failed = (rows ?? []).find((r) => r.platform === platform && r.status === 'failed');
  return `${id}: ${platformName(platform)} has no hand-off ledger row (social-post Issue missing)${failed ? ` (last attempt failed: ${failed.error ?? 'no detail'})` : ''}`;
}

/**
 * Problems found for one day. Pure: takes what was fetched.
 * facts[post.id] = { ledgerRows, imageOk }
 */
export function evaluateHeartbeat(posts, facts, reels = []) {
  const problems = [];
  const replaced = new Map();
  for (const reel of reels) {
    const f = facts[reel.id] ?? {};
    const rows = f.ledgerRows ?? [];
    if (f.videoOk) {
      for (const platform of reel.platforms ?? []) {
        if (!ledgerHasDelivered(rows, platform)) {
          const failed = rows.find((r) => r.platform === platform && r.status === 'failed');
          problems.push(`${reel.id}: ${platformName(platform)} has no posted reel ledger row${failed ? ` (last attempt failed: ${failed.error ?? 'no detail'})` : ''}`);
        }
      }
      if (reel.photo_post === 'replace') {
        const date = String(reel.id).slice(0, 10);
        const platforms = replaced.get(date) ?? new Set();
        for (const platform of reel.platforms ?? []) platforms.add(platform);
        replaced.set(date, platforms);
      }
    }
  }
  for (const post of posts) {
    const expectedPlatforms = post.platforms.filter((platform) => !replaced.get(postDate(post))?.has(platform));
    if (expectedPlatforms.length === 0) continue;
    const f = facts[post.id] ?? {};
    const rows = f.ledgerRows ?? [];
    if (expectedPlatforms.includes('x') && !rows.some((r) => r.platform === 'x' && r.status === 'posted')) {
      const failed = rows.find((r) => r.platform === 'x' && r.status === 'failed');
      problems.push(`${post.id}: X has no posted ledger row${failed ? ` (last attempt failed: ${failed.error ?? 'no detail'})` : ''}`);
    }
    for (const platform of BUFFER_PLATFORMS) {
      if (expectedPlatforms.includes(platform) && !rows.some((r) => r.platform === platform && r.status === 'posted')) {
        const failed = rows.find((r) => r.platform === platform && r.status === 'failed');
        problems.push(`${post.id}: ${platformName(platform)} has no posted ledger row${failed ? ` (last attempt failed: ${failed.error ?? 'no detail'})` : ''}`);
      }
    }
    for (const platform of HAND_OFF_PLATFORMS) {
      if (expectedPlatforms.includes(platform) && !ledgerHasDelivered(rows, platform)) {
        problems.push(missingHandOffProblem(post.id, platform, rows));
      }
    }
    if (expectedPlatforms.some((p) => p !== 'x')) {
      if (!f.imageOk) problems.push(`${post.id}: the image address did not return an image, so the Zaps cannot attach the photo`);
    }
  }
  return problems;
}

export async function run(env = process.env, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const queue = deps.queue ?? JSON.parse(readFileSync(DEFAULT_QUEUE, 'utf8'));
  const issues = validateQueue(queue);
  if (issues.length > 0) throw new Error(`queue is invalid: ${issues.join('; ')}`);
  const reelQueue = loadReelQueue(deps);
  const reelIssues = validateReelQueue(reelQueue, queue);
  if (reelIssues.length > 0) throw new Error(`reel queue is invalid: ${reelIssues.join('; ')}`);

  const now = env.NOW ? Date.parse(env.NOW) : Date.now();
  const afterHour = Number(env.HEARTBEAT_AFTER_HOUR ?? 12);
  const ny = newYorkParts(now);
  const report = { date: ny.date, new_york_hour: ny.hour, checked: [], problems: [], note: '' };
  if (ny.hour < afterHour) {
    report.note = `before ${afterHour}:00 New York; nothing checked`;
    return report;
  }

  const baseUrl = String(env.BASE_URL ?? LIVE_BASE_URL).replace(/\/$/, '');
  const token = String(env.SCHEDULED_CONTENT_BRIDGE_TOKEN ?? '').trim();
  if (!token) throw new Error('SCHEDULED_CONTENT_BRIDGE_TOKEN is required (ledger)');
  const posts = postsDueToday(queue, now);
  const reels = reelsDueToday(reelQueue, queue, now);
  if (posts.length === 0 && reels.length === 0) {
    report.note = 'no automated post is dated today';
    return report;
  }

  const facts = {};
  for (const post of posts) {
    const ledgerRes = await fetchImpl(`${baseUrl}/api/social/ledger?post_id=${encodeURIComponent(post.id)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const ledger = ledgerRes.ok ? await ledgerRes.json() : { rows: [] };
    const image = await fetchImpl(`${baseUrl}/api/social/image/${post.id}`);
    facts[post.id] = {
      ledgerRows: ledger.rows ?? [],
      imageOk: image.ok && (image.headers.get('content-type') ?? '').startsWith('image/'),
    };
    if (!ledgerRes.ok) facts[post.id].ledgerError = ledgerRes.status;
    await image.body?.cancel?.();
    report.checked.push(post.id);
  }
  for (const reel of reels) {
    const ledgerRes = await fetchImpl(`${baseUrl}/api/social/ledger?post_id=${encodeURIComponent(reel.id)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const ledger = ledgerRes.ok ? await ledgerRes.json() : { rows: [] };
    const video = await fetchImpl(`${baseUrl}/api/social/video/${reel.id}`, { headers: { Range: 'bytes=0-0' } });
    facts[reel.id] = {
      ledgerRows: ledger.rows ?? [],
      videoOk: video.status === 200 || video.status === 206,
    };
    if (!ledgerRes.ok) facts[reel.id].ledgerError = ledgerRes.status;
    await video.body?.cancel?.();
    report.checked.push(reel.id);
  }
  report.problems = evaluateHeartbeat(posts, facts, reels);
  for (const item of [...posts, ...reels]) {
    if (facts[item.id]?.ledgerError) report.problems.push(`${item.id}: the ledger could not be read (HTTP ${facts[item.id].ledgerError})`);
  }
  report.note =
    'Facebook and Instagram hand-off Issues are proven via ledger handed_off/posted (#5704). Zapier Meta delivery within 30 minutes cannot be read from here (#5197); check Zapier if a platform shows no post. Pinterest is Buffer-sent like X when listed.';
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  run()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      if (report.problems.length > 0) {
        console.error(`Heartbeat found ${report.problems.length} problem(s):\n${report.problems.map((p) => `- ${p}`).join('\n')}`);
        process.exit(1);
      }
    })
    .catch((error) => {
      console.error(`ERROR: ${String(error?.message ?? error)}`);
      process.exit(1);
    });
}
