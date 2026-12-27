#!/usr/bin/env node
/**
 * social-metrics-instagram-meta.mjs (#6340, parent #6336, standing metrics Issue #5721)
 *
 * Reads the Instagram Business account's media list from the Meta Graph API and writes the weekly
 * metrics rows (posts, likes as reactions, comments) for the last two completed weeks
 * (Monday to Sunday, New York). Read-only: it never posts, edits or deletes anything on Meta.
 *
 * Design (Product Authority, 2026-12-27): ongoing vendor traffic runs from GitHub, not from an agent
 * session. Zapier stays on the Free plan for Instagram posting only, so Instagram metrics come from the
 * Graph API with a long-lived token held as a GitHub secret.
 *
 * Env:
 *   INSTAGRAM_GRAPH_ACCESS_TOKEN   secret  Meta access token (never printed, never in a URL that is logged)
 *   INSTAGRAM_BUSINESS_ACCOUNT_ID  secret  Instagram Business account id
 *   NOW                            optional ISO instant, tests only
 *
 * Usage: node scripts/ops/social-metrics-instagram-meta.mjs [--out rows.json]
 * Exit:  0 rows written, or not configured (prints {"configured":false}); 1 API or parse error.
 *
 * A metric the API cannot supply is null, never 0. Reach and impressions are not collected here:
 * they need the insights permission and a separate review (see the how-to).
 */

import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const GRAPH_VERSION = 'v21.0';
export const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const TIME_ZONE = 'America/New_York';
const MAX_PAGES = 10;

/** YYYY-MM-DD of an instant in New York. */
export function newYorkDate(instant) {
  const d = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function addDays(ymd, n) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The Monday on or before a YYYY-MM-DD date. */
export function mondayOf(ymd) {
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(ymd, dow === 0 ? -6 : 1 - dow);
}

/** Monday starts of the two most recently completed weeks, newest first. */
export function lastTwoWeeks(todayNy) {
  const thisMonday = mondayOf(todayNy);
  return [addDays(thisMonday, -7), addDays(thisMonday, -14)];
}

/** Rows for the given weeks from a list of media objects ({timestamp, like_count, comments_count}). */
export function buildRows(media, weeks, dataThrough) {
  return weeks.map((weekStart) => {
    const weekEnd = addDays(weekStart, 6);
    const inWeek = media.filter((m) => {
      const day = newYorkDate(m.timestamp);
      return day && day >= weekStart && day <= weekEnd;
    });
    let reactions = 0;
    let comments = 0;
    let hiddenLikes = 0;
    let hiddenComments = 0;
    for (const m of inWeek) {
      if (typeof m.like_count === 'number') reactions += m.like_count;
      else hiddenLikes += 1;
      if (typeof m.comments_count === 'number') comments += m.comments_count;
      else hiddenComments += 1;
    }
    const noted = [];
    if (hiddenLikes) noted.push(`likes hidden or missing on ${hiddenLikes} post(s)`);
    if (hiddenComments) noted.push(`comments missing on ${hiddenComments} post(s)`);
    return {
      week_start: weekStart,
      data_through: dataThrough,
      platform: 'instagram',
      source: 'meta',
      posts: inWeek.length,
      impressions: null,
      reactions: inWeek.length && hiddenLikes === inWeek.length ? null : reactions,
      comments: inWeek.length && hiddenComments === inWeek.length ? null : comments,
      clicks: null,
      saves: null,
      reposts: null,
      engagement_rate: null,
      note: ['Meta Graph API media list; reach and impressions not collected', ...noted].join('; '),
    };
  });
}

/** Strips anything that looks like a token from text that might be printed. */
export function redact(text, token) {
  let out = String(text ?? '');
  if (token) out = out.split(token).join('[redacted]');
  return out.replace(/access_token=[^&\s"']+/g, 'access_token=[redacted]');
}

/**
 * Reads media pages newest first until a post older than `oldestDay` appears or the page cap is reached.
 * `fetchImpl` is injectable for tests. The token is sent as a query parameter (the Graph API's normal
 * form) and is never logged; errors are redacted.
 */
export async function fetchMedia({ accountId, token, oldestDay, fetchImpl = fetch }) {
  const fields = 'id,timestamp,like_count,comments_count,media_type';
  let url = `${GRAPH_BASE}/${encodeURIComponent(accountId)}/media?fields=${fields}&limit=50&access_token=${encodeURIComponent(token)}`;
  const media = [];
  for (let page = 0; page < MAX_PAGES && url; page += 1) {
    let res;
    try {
      res = await fetchImpl(url);
    } catch (err) {
      throw new Error(`Graph API request failed: ${redact(err && err.message, token)}`);
    }
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(`Graph API returned a non-JSON response (HTTP ${res.status})`);
    }
    if (!res.ok || body.error) {
      const e = body.error || {};
      throw new Error(`Graph API error (HTTP ${res.status}): ${redact(e.message || 'unknown', token)} [type=${e.type ?? 'n/a'} code=${e.code ?? 'n/a'}]`);
    }
    const items = Array.isArray(body.data) ? body.data : [];
    media.push(...items);
    const oldest = items.length ? newYorkDate(items[items.length - 1].timestamp) : null;
    if (!items.length || (oldest && oldest < oldestDay)) break;
    url = body.paging && body.paging.next ? body.paging.next : null;
  }
  return media;
}

export async function run({ env = process.env, fetchImpl = fetch, out = null, log = console.log } = {}) {
  const token = env.INSTAGRAM_GRAPH_ACCESS_TOKEN;
  const accountId = env.INSTAGRAM_BUSINESS_ACCOUNT_ID;
  if (!token || !accountId) {
    log(JSON.stringify({ configured: false, missing: [!token && 'INSTAGRAM_GRAPH_ACCESS_TOKEN', !accountId && 'INSTAGRAM_BUSINESS_ACCOUNT_ID'].filter(Boolean) }));
    return { configured: false, rows: [] };
  }
  const now = env.NOW ? new Date(env.NOW) : new Date();
  const today = newYorkDate(now);
  const weeks = lastTwoWeeks(today);
  const media = await fetchMedia({ accountId, token, oldestDay: weeks[1], fetchImpl });
  const rows = buildRows(media, weeks, today);
  if (out) writeFileSync(out, `${JSON.stringify(rows, null, 2)}\n`);
  log(JSON.stringify({ configured: true, weeks, media_read: media.length, rows: rows.map((r) => ({ week_start: r.week_start, posts: r.posts, reactions: r.reactions, comments: r.comments })) }));
  return { configured: true, rows };
}

async function main(argv) {
  const outIdx = argv.indexOf('--out');
  const out = outIdx >= 0 ? argv[outIdx + 1] : null;
  try {
    await run({ out });
    return 0;
  } catch (err) {
    console.error(redact(err && err.message, process.env.INSTAGRAM_GRAPH_ACCESS_TOKEN));
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
