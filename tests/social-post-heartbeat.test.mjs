import { describe, expect, it } from 'vitest';
import { evaluateHeartbeat, newYorkParts, postsDueToday, run } from '../scripts/ops/social-post-heartbeat.mjs';

const post = (over = {}) => ({
  id: 'p1',
  publish_at: '2026-11-10T10:00:00-05:00',
  text: 't',
  photo_id: 1,
  alt_text: 'a',
  platforms: ['x', 'facebook', 'instagram', 'pinterest'],
  sources: 's',
  status: 'approved',
  ...over,
});
const queue = (posts) => ({
  lateness_hours: 4,
  rights_cleared_photo_ids: [1, 2],
  footer_required: 'f',
  automation_starts_at: '2026-11-10T00:00:00-05:00',
  posts: posts.map((p) => ({ ...p, text: 'x\nf' })),
});
const reel = (over = {}) => ({
  id: '2026-11-10-reel',
  publish_at: '2026-11-10T10:00:00-05:00',
  platforms: ['x', 'facebook', 'instagram'],
  photo_post: 'replace',
  status: 'approved',
  ...over,
});

describe('social post heartbeat', () => {
  it('reads the New York date and hour across the clock change', () => {
    expect(newYorkParts(Date.parse('2026-11-10T17:00:00Z'))).toEqual({ date: '2026-11-10', hour: 12 });
    expect(newYorkParts(Date.parse('2026-07-10T16:00:00Z'))).toEqual({ date: '2026-07-10', hour: 12 });
    expect(newYorkParts(Date.parse('2026-11-11T04:59:00Z')).date).toBe('2026-11-10');
  });

  it('selects only automated posts dated today', () => {
    const q = queue([post(), post({ id: 'old', publish_at: '2026-11-09T10:00:00-05:00' }), post({ id: 'next', publish_at: '2026-11-11T10:00:00-05:00' })]);
    expect(postsDueToday(q, Date.parse('2026-11-10T17:00:00Z')).map((p) => p.id)).toEqual(['p1']);
  });

  it('is clean when X is posted, Facebook is posted, Instagram is handed off, and the image works', () => {
    const facts = {
      p1: {
        ledgerRows: [
          { platform: 'x', status: 'posted' },
          { platform: 'facebook', status: 'posted' },
          { platform: 'instagram', status: 'handed_off' },
        ],
        imageOk: true,
      },
    };
    expect(evaluateHeartbeat([post()], facts)).toEqual([]);
  });

  it('reports a missing X row, a failed attempt and a bad image', () => {
    const rows = [
      { platform: 'facebook', status: 'posted' },
      { platform: 'instagram', status: 'handed_off' },
    ];
    expect(evaluateHeartbeat([post()], { p1: { ledgerRows: rows, imageOk: true } }).join()).toMatch(/X has no posted ledger row/);
    expect(
      evaluateHeartbeat([post()], {
        p1: { ledgerRows: [...rows, { platform: 'x', status: 'failed', error: 'boom' }], imageOk: true },
      }).join(),
    ).toMatch(/last attempt failed: boom/);
    expect(
      evaluateHeartbeat([post()], {
        p1: {
          ledgerRows: [
            { platform: 'x', status: 'posted' },
            { platform: 'facebook', status: 'posted' },
            { platform: 'instagram', status: 'handed_off' },
          ],
          imageOk: false,
        },
      }),
    ).toHaveLength(1);
  });

  it('reports a missing Facebook posted row and a missing Instagram hand-off row (#5704, #6292)', () => {
    const facts = {
      p1: {
        ledgerRows: [{ platform: 'x', status: 'posted' }],
        imageOk: true,
      },
    };
    const problems = evaluateHeartbeat([post()], facts).join();
    expect(problems).toMatch(/facebook has no posted ledger row/);
    expect(problems).toMatch(/instagram has no hand-off ledger row/);
    const handedOffOnly = evaluateHeartbeat([post()], { p1: { ledgerRows: [{ platform: 'x', status: 'posted' }, { platform: 'facebook', status: 'handed_off' }, { platform: 'instagram', status: 'handed_off' }], imageOk: true } }).join();
    expect(handedOffOnly).toMatch(/facebook has no posted ledger row/);
  });

  it('expects the reel rows and suppresses replaced photo platforms when the reel is ready', () => {
    const facts = {
      p1: { ledgerRows: [], imageOk: true },
      '2026-11-10-reel': {
        videoOk: true,
        ledgerRows: [
          { platform: 'x', status: 'posted' },
          { platform: 'facebook', status: 'posted' },
          { platform: 'instagram', status: 'handed_off' },
        ],
      },
    };
    expect(evaluateHeartbeat([post()], facts, [reel()])).toEqual([]);
    expect(evaluateHeartbeat([post()], { ...facts, '2026-11-10-reel': { videoOk: true, ledgerRows: [] } }, [reel()]).join()).toMatch(/reel ledger row/);
  });

  it('expects both the reel and photo rows when the reel is also', () => {
    const facts = {
      p1: { ledgerRows: [], imageOk: true },
      '2026-11-10-reel': { videoOk: true, ledgerRows: [{ platform: 'x', status: 'posted' }] },
    };
    expect(evaluateHeartbeat([post({ platforms: ['x'] })], facts, [reel({ platforms: ['x'], photo_post: 'also' })]).join()).toMatch(/p1: X has no posted ledger row/);
    expect(evaluateHeartbeat([post({ platforms: ['x'] })], { ...facts, p1: { ledgerRows: [{ platform: 'x', status: 'posted' }], imageOk: true } }, [reel({ platforms: ['x'], photo_post: 'also' })])).toEqual([]);
  });

  it('falls back to the photo expectations when the reel video is not ready', () => {
    const facts = {
      p1: { ledgerRows: [{ platform: 'x', status: 'posted' }], imageOk: true },
      '2026-11-10-reel': { videoOk: false, ledgerRows: [] },
    };
    expect(evaluateHeartbeat([post({ platforms: ['x'] })], facts, [reel({ platforms: ['x'] })])).toEqual([]);
    expect(evaluateHeartbeat([post({ platforms: ['x'] })], { ...facts, p1: { ledgerRows: [], imageOk: true } }, [reel({ platforms: ['x'] })]).join()).toMatch(/p1: X has no posted ledger row/);
  });

  it('does nothing before the deadline hour', async () => {
    const report = await run({ NOW: '2026-11-10T15:30:00Z', SCHEDULED_CONTENT_BRIDGE_TOKEN: 't' }, { queue: queue([post()]), fetch: async () => { throw new Error('no fetch'); } });
    expect(report.note).toMatch(/before 12:00/);
  });

  it('fetches the ledger and image after the deadline and reports problems', async () => {
    const fetchImpl = async (url) => {
      if (url.includes('/api/social/ledger')) return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      return new Response('IMG', { status: 200, headers: { 'content-type': 'image/jpeg' } });
    };
    const report = await run({ NOW: '2026-11-10T17:00:00Z', SCHEDULED_CONTENT_BRIDGE_TOKEN: 't' }, { queue: queue([post()]), fetch: fetchImpl });
    expect(report.checked).toEqual(['p1']);
    expect(report.problems.join()).toMatch(/X has no posted ledger row/);
    expect(report.problems.join()).toMatch(/facebook has no posted ledger row/);
    expect(report.problems.join()).toMatch(/instagram has no hand-off ledger row/);
  });
});
