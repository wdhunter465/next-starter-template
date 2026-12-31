import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FACEBOOK_CHANNEL_ID, buildFacebookPostArgs, facebookText, run, selectFacebookPosts } from '../scripts/ops/social-post-facebook.mjs';

const real = JSON.parse(readFileSync('data/social-post-queue.json', 'utf8'));
const T = (s) => Date.parse(s);
const POST_ID = '2026-11-10-daily';
const NOW = '2026-11-10T15:30:00Z';
const BUF = 'c'.repeat(24);
const env = { SCHEDULED_CONTENT_BRIDGE_TOKEN: 't', BUFFER_API_KEY: 'k' };
const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x08, 0xe0, 0x06, 0xee, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

function fakeSite(rowsByPost = {}) {
  const writes = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (String(url).includes('/api/social/image/')) return new Response(bytes, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    if (init.method === 'POST') {
      writes.push(JSON.parse(init.body));
      return json(201, { ok: true });
    }
    return json(200, { ok: true, rows: rowsByPost[u.searchParams.get('post_id')] ?? [] });
  };
  return { fetchImpl, writes };
}

function buffer({ error } = {}) {
  const calls = [];
  return {
    calls,
    callTool: async (name, args) => {
      calls.push({ name, args });
      if (name === 'create_post') {
        if (error) throw new Error(error);
        return { id: BUF };
      }
      return { post: { id: BUF, status: 'sent', sentAt: '2026-11-10T15:04:04.649Z', assets: [{ image: { width: 1774, height: 2272 } }] } };
    },
  };
}

describe('Facebook posting through Buffer (#6292)', () => {
  it('selects the due approved posts that list Facebook, after the automation start', () => {
    expect(selectFacebookPosts(real, T('2026-11-09T15:30:00Z'))).toEqual([]);
    expect(selectFacebookPosts(real, T(NOW)).map((p) => p.id)).toEqual([POST_ID]);
  });

  it('builds a send-now Buffer Facebook post with the padded Facebook image and alt text', () => {
    const args = buildFacebookPostArgs(real.posts[1], 'c1', 'https://example.test');
    expect(args).toMatchObject({ channelId: 'c1', schedulingType: 'automatic', mode: 'shareNow', text: facebookText(real.posts[1].text) });
    expect(args.assets[0].image.url).toBe('https://example.test/api/social/image/2026-11-10-daily?for=facebook');
    expect(args.assets[0].image.metadata.altText).toBe(real.posts[1].alt_text);
    expect(args.metadata).toEqual({ facebook: { type: 'post' } });
  });

  it('dry run sends nothing, writes nothing and never calls Buffer', async () => {
    const { fetchImpl, writes } = fakeSite();
    const client = buffer();
    const report = await run({ ...env, NOW }, { fetch: fetchImpl, client });
    expect(report.mode).toBe('dry-run');
    expect(report.skipped[0]).toMatchObject({ id: POST_ID, reason: 'dry run' });
    expect(report.skipped[0].would_post.channelId).toBe(FACEBOOK_CHANNEL_ID);
    expect(writes).toEqual([]);
    expect(client.calls).toEqual([]);
  });

  it('sends once, writes a facebook "posted" row, and does not send again', async () => {
    const client = buffer();
    const first = fakeSite();
    const r1 = await run({ ...env, APPLY: 'true', NOW }, { fetch: first.fetchImpl, client });
    expect(r1.failed).toEqual([]);
    expect(r1.posted).toEqual([{ id: POST_ID, platform_post_id: BUF }]);
    expect(first.writes[0]).toMatchObject({ post_id: POST_ID, platform: 'facebook', status: 'posted', platform_post_id: BUF });
    expect(client.calls.map((c) => c.name)).toEqual(['create_post']);
    expect(client.calls[0].args.channelId).toBe(FACEBOOK_CHANNEL_ID);

    const second = fakeSite({ [POST_ID]: [{ platform: 'facebook', status: 'posted' }] });
    const r2 = await run({ ...env, APPLY: 'true', NOW: '2026-11-10T15:45:00Z' }, { fetch: second.fetchImpl, client });
    expect(r2.skipped[0].reason).toBe('already posted');
    expect(client.calls).toHaveLength(1);
  });

  it('does not count an old Zap hand-off row as sent: the Zap is gone, so the post is still sent', async () => {
    const client = buffer();
    const site = fakeSite({ [POST_ID]: [{ platform: 'facebook', status: 'handed_off', platform_post_id: 'issue#1' }] });
    const report = await run({ ...env, APPLY: 'true', NOW }, { fetch: site.fetchImpl, client });
    expect(report.posted).toHaveLength(1);
    expect(client.calls.map((c) => c.name)).toEqual(['create_post']);
  });

  it("ignores another platform's row: an X or Pinterest row does not stop the Facebook post", async () => {
    const client = buffer();
    const site = fakeSite({ [POST_ID]: [{ platform: 'x', status: 'posted' }, { platform: 'pinterest', status: 'posted' }] });
    const report = await run({ ...env, APPLY: 'true', NOW }, { fetch: site.fetchImpl, client });
    expect(report.posted).toHaveLength(1);
  });

  it('records a failed row and reports it when Buffer errors', async () => {
    const site = fakeSite();
    const report = await run({ ...env, APPLY: 'true', NOW }, { fetch: site.fetchImpl, client: buffer({ error: 'buffer down' }) });
    expect(report.failed[0]).toMatchObject({ id: POST_ID, step: 'buffer' });
    expect(site.writes[0]).toMatchObject({ status: 'failed', platform: 'facebook' });
  });
});
