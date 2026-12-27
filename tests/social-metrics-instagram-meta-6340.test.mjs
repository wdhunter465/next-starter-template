// @vitest-environment node
// Instagram metrics from the Meta Graph API (#6340): week maths, row building, redaction, paging, not-configured.
import { describe, expect, it } from 'vitest';

import { validateRow } from '../scripts/ops/social-metrics-collect.mjs';
import { buildRows, fetchMedia, lastTwoWeeks, mondayOf, newYorkDate, redact, run } from '../scripts/ops/social-metrics-instagram-meta.mjs';

const json = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

describe('weeks', () => {
  it('finds the Monday on or before a date', () => {
    expect(mondayOf('2026-12-27')).toBe('2026-12-21'); // Sunday
    expect(mondayOf('2026-12-28')).toBe('2026-12-28'); // Monday
  });
  it('returns the two completed weeks, newest first', () => {
    expect(lastTwoWeeks('2026-12-28')).toEqual(['2026-12-21', '2026-12-14']);
    expect(lastTwoWeeks('2026-12-31')).toEqual(['2026-12-21', '2026-12-14']);
  });
  it('uses the New York day for a late-night UTC timestamp', () => {
    expect(newYorkDate('2026-12-22T02:00:00+0000')).toBe('2026-12-21');
  });
});

describe('buildRows', () => {
  const media = [
    { timestamp: '2026-12-22T15:00:00+0000', like_count: 10, comments_count: 2 },
    { timestamp: '2026-12-22T03:00:00+0000', like_count: 5, comments_count: 1 }, // Dec 21 evening NY, same week
    { timestamp: '2026-12-15T15:00:00+0000', like_count: 3, comments_count: 0 },
  ];
  it('sums posts, likes and comments per week and passes validation', () => {
    const rows = buildRows(media, ['2026-12-21', '2026-12-14'], '2026-12-28');
    expect(rows[0]).toMatchObject({ platform: 'instagram', source: 'meta', posts: 2, reactions: 15, comments: 3, impressions: null });
    expect(rows[1]).toMatchObject({ posts: 1, reactions: 3, comments: 0 });
    rows.forEach((r) => expect(validateRow(r)).toEqual([]));
  });
  it('reports zero posts as 0 posts with null counts left at 0 sums, and hidden likes as null', () => {
    const empty = buildRows([], ['2026-12-21'], '2026-12-28')[0];
    expect(empty.posts).toBe(0);
    const hidden = buildRows([{ timestamp: '2026-12-22T15:00:00+0000', comments_count: 1 }], ['2026-12-21'], '2026-12-28')[0];
    expect(hidden.reactions).toBeNull();
    expect(hidden.comments).toBe(1);
    expect(hidden.note).toContain('likes hidden');
  });
});

describe('redact', () => {
  it('removes the token and access_token parameters', () => {
    expect(redact('bad abc123 here', 'abc123')).toBe('bad [redacted] here');
    expect(redact('GET /x?access_token=zzz&a=1')).toBe('GET /x?access_token=[redacted]&a=1');
  });
});

describe('fetchMedia', () => {
  it('stops paging once a post older than the window appears', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      return json({ data: [{ timestamp: '2026-12-01T12:00:00+0000' }], paging: { next: 'https://example.test/next' } });
    };
    const media = await fetchMedia({ accountId: '1', token: 'tok', oldestDay: '2026-12-14', fetchImpl });
    expect(media).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });
  it('raises a redacted error on a Graph API error', async () => {
    const fetchImpl = async () => json({ error: { message: 'Invalid token tok', type: 'OAuthException', code: 190 } }, 400);
    await expect(fetchMedia({ accountId: '1', token: 'tok', oldestDay: '2026-12-14', fetchImpl })).rejects.toThrow(/\[redacted\].*OAuthException/);
  });
});

describe('run', () => {
  it('does nothing and calls nothing when the secrets are missing', async () => {
    let called = false;
    const logs = [];
    const out = await run({ env: {}, fetchImpl: async () => { called = true; return json({}); }, log: (l) => logs.push(l) });
    expect(out.configured).toBe(false);
    expect(called).toBe(false);
    expect(logs[0]).toContain('"configured":false');
  });
  it('builds two rows when configured', async () => {
    const fetchImpl = async () => json({ data: [{ timestamp: '2026-12-22T15:00:00+0000', like_count: 4, comments_count: 1 }] });
    const out = await run({ env: { INSTAGRAM_GRAPH_ACCESS_TOKEN: 't', INSTAGRAM_BUSINESS_ACCOUNT_ID: '9', NOW: '2026-12-28T15:00:00Z' }, fetchImpl, log: () => {} });
    expect(out.rows.map((r) => r.week_start)).toEqual(['2026-12-21', '2026-12-14']);
    expect(out.rows[0].posts).toBe(1);
  });
});
