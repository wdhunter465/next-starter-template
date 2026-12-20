import { describe, expect, it } from 'vitest';
import { checkGivebutterKey, checkGivebutterValues, main, summarizeCampaign } from '../scripts/ops/sync-givebutter-secrets-to-pages.mjs';

const KEY = 'test-key-never-printed-123';

describe('givebutter pages sync (#4430)', () => {
  it('requires a key and a numeric campaign id, and never echoes the key', () => {
    const bad = checkGivebutterValues({ apiKey: '', campaignId: 'VLY2WN' });
    expect(bad.refusals).toHaveLength(2);
    const good = checkGivebutterValues({ apiKey: KEY, campaignId: '594479' });
    expect(good.refusals).toEqual([]);
    expect(JSON.stringify(good.facts)).not.toContain(KEY);
  });

  it('keeps only title, status, goal and raised', () => {
    const s = summarizeCampaign({ data: { title: 'T', status: 'unpublished', goal: 10000, raised: '0', email: 'a@b.c', members: [1] } });
    expect(s).toEqual({ title: 'T', status: 'unpublished', goal: 10000, raised: 0 });
    expect(summarizeCampaign(null)).toEqual({ title: null, status: null, goal: null, raised: null });
  });

  it('sends the key as a Bearer header to the campaign URL and returns the status', async () => {
    let seen;
    const fetchImpl = async (url, init) => {
      seen = { url, init };
      return { ok: true, status: 200, json: async () => ({ data: { title: 'T', status: 'active', goal: 1, raised: 2 } }) };
    };
    const r = await checkGivebutterKey({ apiKey: KEY, campaignId: '594479', fetchImpl });
    expect(seen.url).toBe('https://api.givebutter.com/v1/campaigns/594479');
    expect(seen.init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(r).toEqual({ status: 200, summary: { title: 'T', status: 'active', goal: 1, raised: 2 } });
  });

  it('reports a 401 and a network failure without a summary', async () => {
    expect(await checkGivebutterKey({ apiKey: KEY, campaignId: '1', fetchImpl: async () => ({ ok: false, status: 401 }) })).toEqual({ status: 401, summary: null });
    expect(await checkGivebutterKey({ apiKey: KEY, campaignId: '1', fetchImpl: async () => { throw new Error('x'); } })).toEqual({ status: 0, summary: null });
  });

  it('dry run prints no key and exits non-zero when Givebutter refuses the key', async () => {
    const lines = [];
    const orig = console.log;
    console.log = (m) => lines.push(String(m));
    try {
      const code = await main({ GIVEBUTTER_API_KEY: KEY, GIVEBUTTER_CAMPAIGN_ID: '594479', APPLY: 'false' }, async () => ({ ok: false, status: 401 }));
      expect(code).toBe(1);
    } finally {
      console.log = orig;
    }
    const out = lines.join('\n');
    expect(out).not.toContain(KEY);
    expect(out).toContain('"givebutter_http_status": 401');
    expect(out).toContain('"applied": false');
  });
});
