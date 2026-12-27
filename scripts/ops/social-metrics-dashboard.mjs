#!/usr/bin/env node
/**
 * social-metrics-dashboard.mjs (#5721)
 *
 * Builds one static HTML page from data/social-metrics/*.jsonl that compares the four social
 * accounts and shows a weekly trend for each. It shows data and trends only: no drop threshold,
 * no flag and no recommendation (Product Authority, 2026-12-06: a platform decision is strategic
 * and made over time, and changes in approach come before any drop).
 *
 * "Engagement" here is the sum of the interactions a source reports (reactions, comments, clicks,
 * saves, reposts). A source that cannot report an interaction leaves it null, and it counts as
 * nothing; an account with no interaction counts at all is listed as not tracked.
 *
 * Usage: node scripts/ops/social-metrics-dashboard.mjs [--dir data/social-metrics] [--out data/social-metrics/dashboard.html]
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { DEFAULT_DIR, PLATFORMS, loadRows } from './social-metrics-collect.mjs';

export const PLATFORM_LABEL = { facebook: 'Facebook Page', instagram: 'Instagram', pinterest: 'Pinterest', x: 'X' };
// Colour-blind-safe set (Okabe-Ito); every line is also labelled directly.
export const PLATFORM_COLOR = { facebook: '#0072B2', instagram: '#CC79A7', pinterest: '#D55E00', x: '#009E73' };
const INTERACTIONS = ['reactions', 'comments', 'clicks', 'saves', 'reposts'];
const MIN_TREND_WEEKS = 3;

export const NOT_TRACKED_NOTES = [
  'Facebook group: not tracked. Meta removed the Groups API in 2024 and offers no automatic export, and no manual process is adopted.',
];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Latest reading for each platform, source and week (the row with the latest data_through). */
export function latestPerWeek(rows) {
  const best = new Map();
  for (const r of rows) {
    const k = `${r.platform}|${r.source}|${r.week_start}`;
    const cur = best.get(k);
    if (!cur || r.data_through > cur.data_through) best.set(k, r);
  }
  return [...best.values()].sort((a, b) => a.week_start.localeCompare(b.week_start));
}

export const hasInteractions = (r) => INTERACTIONS.some((m) => r[m] !== null && r[m] !== undefined);
export const interactions = (r) => INTERACTIONS.reduce((n, m) => n + (r[m] ?? 0), 0);

/** Weekly series for one platform: only weeks where the source reported interactions and posts. */
export function weeklySeries(rows, platform) {
  return latestPerWeek(rows)
    .filter((r) => r.platform === platform && hasInteractions(r) && (r.posts ?? 0) > 0)
    .map((r) => ({
      week_start: r.week_start,
      data_through: r.data_through,
      posts: r.posts,
      interactions: interactions(r),
      per_post: interactions(r) / r.posts,
      impressions_per_post: r.impressions === null || r.impressions === undefined ? null : r.impressions / r.posts,
    }));
}

/** Direction of the weekly interactions-per-post series (least-squares slope). */
export function trendOf(series) {
  if (series.length < MIN_TREND_WEEKS) {
    return { direction: 'not enough history', weeks: series.length, slope: null, note: `needs ${MIN_TREND_WEEKS} weeks, has ${series.length}` };
  }
  const n = series.length;
  const ys = series.map((s) => s.per_post);
  const xs = series.map((_, i) => i);
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  const num = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0);
  const den = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  const slope = den === 0 ? 0 : num / den;
  const tolerance = Math.max(0.05, 0.05 * my);
  const direction = Math.abs(slope) < tolerance ? 'flat' : slope > 0 ? 'rising' : 'falling';
  return { direction, weeks: n, slope, note: `${slope >= 0 ? '+' : ''}${slope.toFixed(2)} interactions per post each week` };
}

/** One summary line per platform for the comparison. */
export function summarise(rows) {
  const latest = latestPerWeek(rows);
  return PLATFORMS.map((platform) => {
    const mine = latest.filter((r) => r.platform === platform);
    const counted = mine.filter((r) => hasInteractions(r) && (r.posts ?? 0) > 0);
    const posts = counted.reduce((n, r) => n + r.posts, 0);
    const acts = counted.reduce((n, r) => n + interactions(r), 0);
    const withImp = counted.filter((r) => r.impressions !== null && r.impressions !== undefined);
    const impPosts = withImp.reduce((n, r) => n + r.posts, 0);
    const imps = withImp.reduce((n, r) => n + r.impressions, 0);
    const series = weeklySeries(rows, platform);
    let status = 'tracked';
    let reason = null;
    if (!mine.length) { status = 'not tracked'; reason = 'no data collected yet'; }
    else if (!counted.length) { status = 'not tracked'; reason = 'the source reports posts but no likes, comments or clicks'; }
    return {
      platform,
      label: PLATFORM_LABEL[platform],
      status,
      reason,
      sources: [...new Set(mine.map((r) => r.source))],
      weeks: counted.length,
      posts,
      interactions: acts,
      per_post: posts ? acts / posts : null,
      impressions_per_post: impPosts ? imps / impPosts : null,
      trend: trendOf(series),
      series,
    };
  });
}

const fmt = (v, d = 1) => (v === null || v === undefined ? 'n/a' : Number(v).toFixed(d));

function barChart(summary) {
  const rows = summary.filter((s) => s.per_post !== null);
  const max = Math.max(1, ...rows.map((s) => s.per_post));
  const W = 640, rowH = 40, left = 130, h = rows.length * rowH + 20;
  const bars = rows.map((s, i) => {
    const y = 10 + i * rowH;
    const w = Math.max(2, ((W - left - 70) * s.per_post) / max);
    return `<text x="${left - 8}" y="${y + 20}" text-anchor="end" class="lbl">${esc(s.label)}</text>`
      + `<rect x="${left}" y="${y + 4}" width="${w.toFixed(1)}" height="22" rx="3" fill="${PLATFORM_COLOR[s.platform]}"/>`
      + `<text x="${left + w + 6}" y="${y + 20}" class="val">${fmt(s.per_post, 2)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="Interactions per post by account">${bars || '<text x="10" y="30" class="lbl">No tracked accounts yet</text>'}</svg>`;
}

function lineChart(summary) {
  const weeks = [...new Set(summary.flatMap((s) => s.series.map((p) => p.week_start)))].sort();
  const W = 640, H = 300, L = 46, R = 90, T = 16, B = 40;
  if (weeks.length < 2) return `<svg viewBox="0 0 ${W} 80" role="img" aria-label="Weekly trend"><text x="10" y="40" class="lbl">A trend needs at least two weeks of data.</text></svg>`;
  const max = Math.max(1, ...summary.flatMap((s) => s.series.map((p) => p.per_post)));
  const x = (w) => L + ((W - L - R) * weeks.indexOf(w)) / (weeks.length - 1);
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const grid = [0, 0.5, 1].map((f) => `<line x1="${L}" x2="${W - R}" y1="${y(max * f).toFixed(1)}" y2="${y(max * f).toFixed(1)}" class="grid"/><text x="${L - 6}" y="${(y(max * f) + 4).toFixed(1)}" text-anchor="end" class="axis">${fmt(max * f, 1)}</text>`).join('');
  const ticks = weeks.map((w) => `<text x="${x(w).toFixed(1)}" y="${H - 14}" text-anchor="middle" class="axis">${esc(w.slice(5))}</text>`).join('');
  const lines = summary.filter((s) => s.series.length).map((s) => {
    const pts = s.series.map((p) => `${x(p.week_start).toFixed(1)},${y(p.per_post).toFixed(1)}`);
    const last = s.series[s.series.length - 1];
    const dots = s.series.map((p) => `<circle cx="${x(p.week_start).toFixed(1)}" cy="${y(p.per_post).toFixed(1)}" r="3.5" fill="${PLATFORM_COLOR[s.platform]}"><title>${esc(s.label)}, week of ${esc(p.week_start)}: ${fmt(p.per_post, 2)} per post</title></circle>`).join('');
    return `<polyline points="${pts.join(' ')}" fill="none" stroke="${PLATFORM_COLOR[s.platform]}" stroke-width="2.5"/>${dots}`
      + `<text x="${(x(last.week_start) + 8).toFixed(1)}" y="${(y(last.per_post) + 4).toFixed(1)}" class="lbl" fill="${PLATFORM_COLOR[s.platform]}">${esc(s.label)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly interactions per post by account">${grid}${ticks}${lines}</svg>`;
}

export function renderHtml(rows, generatedAt = new Date().toISOString()) {
  const summary = summarise(rows);
  const tr = summary.map((s) => `<tr><th scope="row"><span class="sw" style="background:${PLATFORM_COLOR[s.platform]}"></span>${esc(s.label)}</th>`
    + `<td>${esc(s.status)}${s.reason ? ` <small>(${esc(s.reason)})</small>` : ''}</td>`
    + `<td>${esc(s.sources.join(', ') || 'n/a')}</td><td>${s.weeks}</td><td>${s.posts}</td><td>${s.interactions}</td>`
    + `<td>${fmt(s.per_post, 2)}</td><td>${fmt(s.impressions_per_post, 1)}</td>`
    + `<td>${esc(s.trend.direction)} <small>${esc(s.trend.note)}</small></td></tr>`).join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LGFC social performance</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;margin:0;padding:24px;max-width:860px;margin-inline:auto;color:#1b1f23;background:#fff}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px}p.sub{margin:0 0 16px;color:#57606a}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border-bottom:1px solid #d0d7de;padding:6px 8px;text-align:left;vertical-align:top}
thead th{background:#f6f8fa}.sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px}
svg{width:100%;height:auto}.lbl{font-size:13px;fill:#1b1f23}.val{font-size:13px;fill:#1b1f23}.axis{font-size:11px;fill:#57606a}.grid{stroke:#d0d7de;stroke-width:1}
small{color:#57606a}.note{background:#f6f8fa;border-left:4px solid #8c959f;padding:8px 12px;margin:8px 0}
@media (prefers-color-scheme:dark){body{background:#0d1117;color:#e6edf3}.lbl,.val{fill:#e6edf3}.axis{fill:#9da7b3}.grid{stroke:#30363d}th,td{border-color:#30363d}thead th,.note{background:#161b22}small,p.sub{color:#9da7b3}}
</style></head><body>
<h1>LGFC social performance</h1>
<p class="sub">Four accounts, weekly. Generated ${esc(generatedAt)}. Data and trends only: this page makes no drop recommendation.</p>
<h2>Interactions per post, by account</h2>
<p class="sub">Reactions + comments + clicks + saves + reposts, divided by posts, over all tracked weeks.</p>
${barChart(summary)}
<h2>Weekly trend</h2>
<p class="sub">Interactions per post, by week starting Monday. Each point shows its value on hover.</p>
${lineChart(summary)}
<h2>Detail</h2>
<table><thead><tr><th>Account</th><th>Status</th><th>Source</th><th>Weeks</th><th>Posts</th><th>Interactions</th><th>Per post</th><th>Impressions per post</th><th>Trend</th></tr></thead><tbody>${tr}</tbody></table>
${NOT_TRACKED_NOTES.map((n) => `<p class="note">${esc(n)}</p>`).join('')}
<p class="sub">A trend needs ${MIN_TREND_WEEKS} weeks of data. Sources differ: Instagram (Meta Graph API) and the Facebook Page (Zapier) report likes and comments only; X and Pinterest come from Buffer. Compare accounts with that in mind.</p>
</body></html>
`;
}

function main(argv) {
  const get = (flag, fallback) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : fallback);
  const dir = resolve(get('--dir', DEFAULT_DIR));
  const out = resolve(get('--out', `${DEFAULT_DIR}/dashboard.html`));
  const { rows, bad } = loadRows(dir);
  if (bad.length) console.error(`Skipped ${bad.length} invalid line(s): ${JSON.stringify(bad)}`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, renderHtml(rows));
  console.log(`Wrote ${out} from ${rows.length} row(s).`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
