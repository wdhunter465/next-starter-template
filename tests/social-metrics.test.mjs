// @vitest-environment node
// Social metrics (#5721): append-only history, validation, trend, and the dashboard page.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { appendRows, loadRows, validateRow } from '../scripts/ops/social-metrics-collect.mjs';
import { latestPerWeek, renderHtml, summarise, trendOf, weeklySeries } from '../scripts/ops/social-metrics-dashboard.mjs';

const row = (o = {}) => ({
  week_start: '2026-11-09', data_through: '2026-11-15', platform: 'x', source: 'buffer',
  posts: 7, impressions: 100, reactions: 5, comments: 0, clicks: 1, saves: null, reposts: 0, engagement_rate: 6, ...o,
});
const tmp = () => mkdtempSync(join(tmpdir(), 'metrics-'));

describe('validateRow', () => {
  it('accepts a good row', () => expect(validateRow(row())).toEqual([]));
  it('rejects a week_start that is not a Monday', () => expect(validateRow(row({ week_start: '2026-11-10' }))).toContain('week_start must be a Monday'));
  it('rejects an unknown platform and a negative count', () => {
    expect(validateRow(row({ platform: 'group' })).length).toBe(1);
    expect(validateRow(row({ posts: -1 })).length).toBe(1);
  });
});

describe('appendRows', () => {
  it('appends once and skips the same reading the second time', () => {
    const dir = tmp();
    expect(appendRows([row()], dir).added).toHaveLength(1);
    const again = appendRows([row()], dir);
    expect(again.added).toHaveLength(0);
    expect(again.skipped).toHaveLength(1);
    expect(loadRows(dir).rows).toHaveLength(1);
  });
  it('keeps an earlier reading when a later one for the same week arrives', () => {
    const dir = tmp();
    appendRows([row({ data_through: '2026-11-12', posts: 4 })], dir);
    appendRows([row({ data_through: '2026-11-15', posts: 7 })], dir);
    const { rows } = loadRows(dir);
    expect(rows).toHaveLength(2);
    expect(latestPerWeek(rows)).toHaveLength(1);
    expect(latestPerWeek(rows)[0].posts).toBe(7);
  });
  it('reports invalid rows and writes nothing for them', () => {
    const dir = tmp();
    const res = appendRows([row({ source: 'manual' })], dir);
    expect(res.invalid).toHaveLength(1);
    expect(loadRows(dir).rows).toHaveLength(0);
  });
  it('never rewrites an existing file', () => {
    const dir = tmp();
    appendRows([row()], dir);
    const first = readFileSync(join(dir, '2026-11.jsonl'), 'utf8');
    appendRows([row({ platform: 'pinterest', source: 'buffer' })], dir);
    expect(readFileSync(join(dir, '2026-11.jsonl'), 'utf8').startsWith(first)).toBe(true);
  });
});

describe('trend', () => {
  const weeks = (vals) => vals.map((v, i) => row({ week_start: ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'][i], data_through: ['2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29'][i], posts: 5, reactions: v, comments: 0, clicks: 0, reposts: 0 }));
  it('needs three weeks', () => expect(trendOf(weeklySeries(weeks([1, 2]), 'x')).direction).toBe('not enough history'));
  it('reads rising, falling and flat', () => {
    expect(trendOf(weeklySeries(weeks([1, 5, 9]), 'x')).direction).toBe('rising');
    expect(trendOf(weeklySeries(weeks([9, 5, 1]), 'x')).direction).toBe('falling');
    expect(trendOf(weeklySeries(weeks([5, 5, 5]), 'x')).direction).toBe('flat');
  });
});

describe('summary and page', () => {
  const rows = [
    row(),
    row({ platform: 'facebook', source: 'zapier', reactions: null, comments: null, clicks: null, reposts: null, impressions: null }),
  ];
  it('lists an account with no interaction counts as not tracked', () => {
    const fb = summarise(rows).find((s) => s.platform === 'facebook');
    expect(fb.status).toBe('not tracked');
    expect(summarise(rows).find((s) => s.platform === 'pinterest').status).toBe('not tracked');
  });
  it('renders the four accounts, the group note, and no drop recommendation', () => {
    const html = renderHtml(rows, '2026-12-06T00:00:00Z');
    for (const name of ['Facebook Page', 'Instagram', 'Pinterest', 'X']) expect(html).toContain(name);
    expect(html).toContain('Facebook group: not tracked');
    expect(html.toLowerCase()).not.toMatch(/should be dropped|recommend dropping|drop this/);
  });
  it('escapes text from rows', () => {
    const html = renderHtml([row({ note: '<script>x</script>' })]);
    expect(html).not.toContain('<script>x');
  });
});
