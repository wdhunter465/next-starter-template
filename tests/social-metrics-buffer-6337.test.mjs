// @vitest-environment node
// Buffer weekly metrics (#6337): window, mapping, null rules, not-configured, missing channel.
import { describe, expect, it } from 'vitest';

import { validateRow } from '../scripts/ops/social-metrics-collect.mjs';
import { newYorkOffset, rowFromMetrics, run, weekWindow } from '../scripts/ops/social-metrics-buffer.mjs';

describe('weekWindow', () => {
  it('uses the New York offset on each end (winter)', () => {
    expect(weekWindow('2026-12-14')).toEqual({ start: '2026-12-14T00:00:00-05:00', end: '2026-12-20T23:59:59-05:00' });
  });
  it('handles the daylight-saving change inside a week', () => {
    expect(newYorkOffset('2027-03-14')).toBe('-04:00');
    const w = weekWindow('2027-03-08');
    expect(w.start.endsWith('-05:00')).toBe(true);
    expect(w.end.endsWith('-04:00')).toBe(true);
  });
});

describe('rowFromMetrics', () => {
  const fb = { metrics: [
    { type: 'postCount', value: 7 }, { type: 'reactions', value: 433 }, { type: 'comments', value: 10 },
    { type: 'engagementRate', value: 7.61 }, { type: 'impressions', value: 12368 }, { type: 'reach', value: 9561 },
    { type: 'shares', value: 20 }, { type: 'clicks', value: 478 },
  ], metricsUpdatedAt: '2026-12-27T09:44:36.717Z' };
  it('maps Facebook fields, drops reach, stores shares as reposts, leaves saves null', () => {
    const r = rowFromMetrics('facebook', '2026-12-14', '2026-12-27', fb);
    expect(r).toMatchObject({ platform: 'facebook', source: 'buffer', posts: 7, reactions: 433, comments: 10, impressions: 12368, clicks: 478, reposts: 20, engagement_rate: 7.61, saves: null });
    expect(r.reach).toBeUndefined();
    expect(validateRow(r)).toEqual([]);
  });
  it('keeps real zeros but flags an all-zero week with posts', () => {
    const r = rowFromMetrics('pinterest', '2026-12-14', '2026-12-27', { metrics: [{ type: 'postCount', value: 11 }, { type: 'reactions', value: 0 }, { type: 'clicks', value: 0 }, { type: 'impressions', value: 0 }, { type: 'saves', value: 0 }, { type: 'comments', value: 0 }] });
    expect(r.posts).toBe(11);
    expect(r.impressions).toBe(0);
    expect(r.note).toContain('no engagement');
  });
  it('gives all-null metrics for an empty response', () => {
    const r = rowFromMetrics('x', '2026-12-14', '2026-12-27', null);
    expect(r.posts).toBeNull();
    expect(validateRow(r)).toEqual([]);
  });
});

function fakeBuffer(channels) {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const reply = (result) => ({ ok: true, status: 200, headers: { get: (k) => (k === "content-type" ? "application/json" : null) }, text: async () => JSON.stringify({ jsonrpc: '2.0', id: body.id, result }) });
    if (body.method === 'notifications/initialized') return { ok: true, status: 202, headers: { get: () => null }, text: async () => '' };
    if (body.method === 'initialize') return reply({});
    const name = body.params.name;
    const data = name === 'get_account' ? { organizations: [{ organizationId: 'o1' }] }
      : name === 'list_channels' ? channels
        : { metrics: [{ type: 'postCount', value: 3 }, { type: 'reactions', value: 2 }] };
    return reply({ content: [{ type: 'text', text: JSON.stringify(data) }] });
  };
  return { fetchImpl, calls };
}

describe('run', () => {
  it('does nothing when the key is missing', async () => {
    const logs = [];
    const out = await run({ env: {}, fetchImpl: async () => { throw new Error('should not be called'); }, log: (l) => logs.push(l) });
    expect(out.configured).toBe(false);
    expect(logs[0]).toContain('"configured":false');
  });
  it('reads two weeks for each of the three channels and never writes', async () => {
    const { fetchImpl, calls } = fakeBuffer([
      { id: 'a', service: 'facebook' }, { id: 'b', service: 'pinterest' }, { id: 'c', service: 'twitter' },
    ]);
    const out = await run({ env: { BUFFER_API_KEY: 'k', NOW: '2026-12-28T15:00:00Z' }, fetchImpl, log: () => {} });
    expect(out.rows).toHaveLength(6);
    expect(out.rows.map((r) => r.platform)).toEqual(['facebook', 'facebook', 'pinterest', 'pinterest', 'x', 'x']);
    const toolCalls = calls.filter((c) => c.method === 'tools/call').map((c) => c.params.name);
    expect(new Set(toolCalls)).toEqual(new Set(['get_account', 'list_channels', 'get_aggregated_post_metrics']));
  });
  it('reports a channel that is missing or disconnected', async () => {
    const { fetchImpl } = fakeBuffer([{ id: 'a', service: 'facebook' }, { id: 'c', service: 'twitter', isDisconnected: true }]);
    const out = await run({ env: { BUFFER_API_KEY: 'k', NOW: '2026-12-28T15:00:00Z' }, fetchImpl, log: () => {} });
    expect(out.missing).toEqual(['pinterest', 'x']);
    expect(out.rows).toHaveLength(2);
  });
});
