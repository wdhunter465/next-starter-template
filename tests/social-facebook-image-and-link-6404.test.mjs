import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FACEBOOK_WEBSITE_LINE, facebookText, facebookImageReady, run } from '../scripts/ops/social-post-facebook.mjs';
import { LOOKAHEAD_MS, fetchOriginalFor, photosNeedingVariant } from '../scripts/ops/social-pad-prepare.mjs';

const real = JSON.parse(readFileSync('data/social-post-queue.json', 'utf8'));
const POST_ID = '2026-11-10-daily';
const BUF = 'c'.repeat(24);
const env = { SCHEDULED_CONTENT_BRIDGE_TOKEN: 't', BUFFER_API_KEY: 'k' };
const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x08, 0xe0, 0x06, 0xee, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

function site({ failover = false, status = 200 } = {}) {
  return async (url, init = {}) => {
    const json = (st, body) => new Response(JSON.stringify(body), { status: st, headers: { 'content-type': 'application/json' } });
    if (String(url).includes('/api/social/image/')) {
      const headers = { 'content-type': 'image/jpeg', ...(failover ? { 'x-social-image': 'failover' } : {}) };
      return new Response(bytes, { status, headers });
    }
    if (init.method === 'POST') return json(201, { ok: true });
    return json(200, { ok: true, rows: [] });
  };
}

function buffer() {
  const calls = [];
  return {
    calls,
    callTool: async (name, args) => {
      calls.push({ name, args });
      if (name === 'create_post') return { id: BUF };
      return { post: { id: BUF, status: 'sent', sentAt: '2026-11-10T15:04:04.649Z', assets: [{ image: { width: 1080, height: 1350 } }] } };
    },
  };
}

describe('Facebook text has no website link (#6404)', () => {
  it('turns both closing lines into plain words with no URL', () => {
    const a = 'Gehrig reached 2,721 career hits.\n\nExplore his story with the Lou Gehrig Fan Club. Find us at lougehrigfanclub.com.';
    const b = 'Gehrig hit .313 in 1926.\n\nExplore his story with the Lou Gehrig Fan Club:\nhttps://lougehrigfanclub.com';
    expect(facebookText(a)).toBe(`Gehrig reached 2,721 career hits.\n\n${FACEBOOK_WEBSITE_LINE}`);
    expect(facebookText(b)).toBe(`Gehrig hit .313 in 1926.\n\n${FACEBOOK_WEBSITE_LINE}`);
    expect(FACEBOOK_WEBSITE_LINE).toBe('Check out the website: LouGehrigFanClub.com');
  });

  it('is idempotent and rewrites a stray link elsewhere in the text', () => {
    const once = facebookText('See https://www.lougehrigfanclub.com/about for more.');
    expect(once).toBe('See LouGehrigFanClub.com for more.');
    expect(facebookText(facebookText('x\n\nExplore his story with the Lou Gehrig Fan Club. Find us at lougehrigfanclub.com.'))).toBe(`x\n\n${FACEBOOK_WEBSITE_LINE}`);
  });

  it('leaves no "://" and no lowercase site address in any approved post of the real queue', () => {
    for (const post of real.posts) {
      const text = facebookText(post.text);
      expect(text, post.id).not.toContain('://');
      expect(text, post.id).not.toContain('lougehrigfanclub.com');
    }
  });
});

describe('Facebook never posts the membership-card stand-in (#6404)', () => {
  it('facebookImageReady is false for the failover header and for a non-OK reply, true otherwise', async () => {
    const post = { id: POST_ID };
    expect((await facebookImageReady(site({ failover: true }), post, 'https://x')).ready).toBe(false);
    expect((await facebookImageReady(site({ status: 502 }), post, 'https://x')).ready).toBe(false);
    expect((await facebookImageReady(site(), post, 'https://x')).ready).toBe(true);
    expect((await facebookImageReady(async () => { throw new Error('boom'); }, post, 'https://x')).ready).toBe(false);
  });

  it('holds the post on the failover, sends nothing and writes no ledger row', async () => {
    const client = buffer();
    const writes = [];
    const base = site({ failover: true });
    const fetchImpl = async (url, init = {}) => {
      if (init.method === 'POST') writes.push(init.body);
      return base(url, init);
    };
    const report = await run({ ...env, APPLY: 'true', NOW: '2026-11-10T15:30:00Z' }, { fetch: fetchImpl, client });
    expect(client.calls).toEqual([]);
    expect(writes).toEqual([]);
    expect(report.posted).toEqual([]);
    expect(report.failed).toEqual([]);
    expect(report.skipped[0].reason).toMatch(/^held: image route served the membership-card failover/);
  });

  it('turns the hold into a reported failure once the post is more than an hour late', async () => {
    const client = buffer();
    const report = await run({ ...env, APPLY: 'true', NOW: '2026-11-10T16:10:00Z' }, { fetch: site({ failover: true }), client });
    expect(client.calls).toEqual([]);
    expect(report.failed[0]).toMatchObject({ id: POST_ID, step: 'image-not-ready' });
  });

  it('sends the post, with link-free text, when the image is the real photo', async () => {
    const client = buffer();
    const report = await run({ ...env, APPLY: 'true', NOW: '2026-11-10T15:30:00Z' }, { fetch: site(), client });
    expect(report.posted).toEqual([{ id: POST_ID, platform_post_id: BUF }]);
    expect(client.calls[0].args.text).not.toContain('://');
    expect(client.calls[0].args.text).toContain(FACEBOOK_WEBSITE_LINE);
  });
});

describe('the padded copy is built before the post is due (#6404)', () => {
  let photo = 100;
  const at = (iso) => ({ id: `p-${iso}`, publish_at: iso, status: 'approved', photo_id: photo++, platforms: ['facebook', 'instagram'] });
  const queue = (posts) => ({ lateness_hours: 4, posts });

  it('includes a post due within the lookahead window, not one beyond it, not a skipped one', () => {
    const now = Date.parse('2026-12-31T14:11:00Z');
    const soon = at('2026-12-31T15:00:00Z');
    const tomorrow = at('2027-01-01T15:00:00Z');
    const far = at('2027-01-03T15:00:00Z');
    const skipped = { ...at('2027-01-01T16:00:00Z'), status: 'skipped' };
    const ids = photosNeedingVariant(queue([soon, tomorrow, far, skipped]), now).map((x) => x.postId);
    expect(ids).toEqual([soon.id, tomorrow.id]);
    expect(LOOKAHEAD_MS).toBe(30 * 3_600_000);
  });

  it('still includes a post that is due now', () => {
    const now = Date.parse('2026-12-31T15:10:00Z');
    const due = at('2026-12-31T15:00:00Z');
    expect(photosNeedingVariant(queue([due]), now).map((x) => x.postId)).toEqual([due.id]);
  });
});

describe('the original for a copy built ahead of time (#6404)', () => {
  const sleep = async () => {};
  it('uses the social route when the post is published, and the photo route when that answers 404', async () => {
    const seen = [];
    const ok = async (url) => (seen.push(url), new Response('x', { status: 200 }));
    await fetchOriginalFor(ok, 'https://s', 'p1', 9570, sleep);
    expect(seen).toEqual(['https://s/api/social/image/p1']);

    const seen2 = [];
    const early = async (url) => (seen2.push(url), String(url).includes('/social/image/') ? new Response('no', { status: 404 }) : new Response('x', { status: 200 }));
    const res = await fetchOriginalFor(early, 'https://s', 'p1', 9570, sleep);
    expect(res.ok).toBe(true);
    expect(seen2).toEqual(['https://s/api/social/image/p1', 'https://s/api/photo-media/9570']);
  });

  it('does not hide a real failure behind the fallback', async () => {
    const down = async () => new Response('x', { status: 403 });
    await expect(fetchOriginalFor(down, 'https://s', 'p1', 9570, sleep)).rejects.toThrow('original fetch 403');
  });
});
