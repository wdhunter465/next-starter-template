#!/usr/bin/env node
/**
 * social-metrics-buffer.mjs (#6337, parent #6336, standing metrics Issue #5721)
 *
 * Reads weekly post metrics for the Facebook Page, Pinterest and X from Buffer
 * (get_aggregated_post_metrics, the existing BUFFER_API_KEY) for the last two completed weeks
 * (Monday to Sunday, New York) and writes rows in the schema of social-metrics-collect.mjs.
 * Read-only: it never creates, edits or deletes anything in Buffer. The key is never printed.
 *
 * Mapping: postCount -> posts, reactions, comments, clicks, saves, impressions, engagementRate ->
 * engagement_rate, reposts -> reposts, and Facebook `shares` -> reposts (same as earlier weekly rows).
 * A metric Buffer does not return for a channel is null, never 0. Reach and views are not stored.
 *
 * Env: BUFFER_API_KEY (secret), NOW (optional ISO instant, tests only)
 * Usage: node scripts/ops/social-metrics-buffer.mjs [--out rows.json]
 * Exit:  0 rows written or not configured ({"configured":false}); 1 on a Buffer error.
 */

import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BufferMcp, findFirst } from './buffer-mcp.mjs';
import { lastTwoWeeks, newYorkDate } from './social-metrics-instagram-meta.mjs';

const SERVICES = { facebook: 'facebook', pinterest: 'pinterest', twitter: 'x' };
const TYPE_TO_FIELD = {
  postCount: 'posts',
  impressions: 'impressions',
  reactions: 'reactions',
  comments: 'comments',
  clicks: 'clicks',
  saves: 'saves',
  reposts: 'reposts',
  shares: 'reposts',
  engagementRate: 'engagement_rate',
};

/** New York UTC offset such as -05:00 for a YYYY-MM-DD date at midday. */
export function newYorkOffset(ymd) {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${ymd}T12:00:00Z`))
    .find((p) => p.type === 'timeZoneName').value; // "GMT-05:00"
  const m = /GMT([+-]\d{2}:\d{2})/.exec(part);
  return m ? m[1] : '+00:00';
}

function addDays(ymd, n) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Monday 00:00:00 to Sunday 23:59:59, New York, as ISO strings with offset. */
export function weekWindow(weekStart) {
  const end = addDays(weekStart, 6);
  return {
    start: `${weekStart}T00:00:00${newYorkOffset(weekStart)}`,
    end: `${end}T23:59:59${newYorkOffset(end)}`,
  };
}

/** One row from a Buffer aggregate response ({metrics:[{type,value}]}). */
export function rowFromMetrics(platform, weekStart, dataThrough, response) {
  const row = {
    week_start: weekStart,
    data_through: dataThrough,
    platform,
    source: 'buffer',
    posts: null, impressions: null, reactions: null, comments: null, clicks: null, saves: null, reposts: null, engagement_rate: null,
    note: null,
  };
  const metrics = Array.isArray(response?.metrics) ? response.metrics : [];
  for (const m of metrics) {
    const field = TYPE_TO_FIELD[m?.type];
    if (field && typeof m.value === 'number' && Number.isFinite(m.value) && m.value >= 0) row[field] = m.value;
  }
  const notes = [];
  if (response?.metricsUpdatedAt) notes.push(`Buffer metrics updated ${String(response.metricsUpdatedAt).slice(0, 16)}Z`);
  if (platform === 'facebook') notes.push('Facebook shares stored as reposts');
  if (row.posts > 0 && ['impressions', 'reactions', 'comments', 'clicks', 'saves'].every((k) => row[k] === 0 || row[k] === null)) {
    notes.push('Buffer reports no engagement for these posts; may be a Buffer reporting gap');
  }
  row.note = notes.join('; ') || null;
  return row;
}

export async function run({ env = process.env, fetchImpl = fetch, out = null, log = console.log } = {}) {
  const key = String(env.BUFFER_API_KEY ?? '').trim();
  if (!key) {
    log(JSON.stringify({ configured: false, missing: ['BUFFER_API_KEY'] }));
    return { configured: false, rows: [] };
  }
  const client = new BufferMcp(key, fetchImpl);
  await client.initialize();
  const account = await client.callTool('get_account', {});
  const orgs = findFirst(account, 'organizations') ?? [];
  const orgId = Array.isArray(orgs) ? orgs[0]?.organizationId ?? orgs[0]?.id : undefined;
  if (!orgId) throw new Error('Buffer account returned no organization');
  const listed = await client.callTool('list_channels', { organizationId: orgId });
  const channels = Array.isArray(listed) ? listed : (findFirst(listed, 'channels') ?? []);
  const now = env.NOW ? new Date(env.NOW) : new Date();
  const today = newYorkDate(now);
  const weeks = lastTwoWeeks(today);
  const rows = [];
  const missing = [];
  for (const [service, platform] of Object.entries(SERVICES)) {
    const channel = channels.find((c) => c.service === service && !c.isDisconnected);
    if (!channel) {
      missing.push(platform);
      continue;
    }
    for (const weekStart of weeks) {
      const { start, end } = weekWindow(weekStart);
      const res = await client.callTool('get_aggregated_post_metrics', {
        organizationId: orgId,
        channelIds: [channel.id],
        startDateTime: start,
        endDateTime: end,
      });
      rows.push(rowFromMetrics(platform, weekStart, today, res));
    }
  }
  if (out) writeFileSync(out, `${JSON.stringify(rows, null, 2)}\n`);
  log(JSON.stringify({ configured: true, weeks, rows: rows.length, channels_missing: missing }));
  return { configured: true, rows, missing };
}

async function main(argv) {
  const outIdx = argv.indexOf('--out');
  const out = outIdx >= 0 ? argv[outIdx + 1] : null;
  try {
    const result = await run({ out });
    return result.missing && result.missing.length ? 1 : 0;
  } catch (err) {
    console.error(String(err?.message ?? err).replaceAll(process.env.BUFFER_API_KEY || '\u0000', '[redacted]'));
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((c) => { process.exitCode = c; });
