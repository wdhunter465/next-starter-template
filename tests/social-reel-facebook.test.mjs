import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FACEBOOK_CHANNEL_ID, buildFacebookReelArgs, run } from '../scripts/ops/social-post-facebook.mjs';

const real = JSON.parse(readFileSync('data/social-post-queue.json', 'utf8'));
const BASE = 'https://x.test';
const NOW = '2026-12-10T15:30:00Z';
const PHOTO = '2026-12-10-daily';
const REEL_ID = '2026-12-10-reel';
const BUF = 'd'.repeat(24);
// The real queue has five cleared photos; a reel needs ten, so the tests add five more ids (not photos anyone posts).
const queue = { ...real, rights_cleared_photo_ids: [...real.rights_cleared_photo_ids, 901, 902, 903, 904, 905] };
const photoIds = queue.rights_cleared_photo_ids.slice(0, 10);
const reel = (over = {}) => ({
  id: REEL_ID,
  publish_at: '2026-12-10T10:00:00-05:00',
  theme: 'Test reel',
  caption: `A reel caption.\n\n${real.footer_required}`,
  photo_ids: photoIds,
  alt_texts: photoIds.map((id) => `Photo ${id}`),
  seconds_per_photo: 3,
  platforms: ['facebook', 'instagram', 'x'],
  photo_post: 'replace',
  status: 'approved',
  ...over,
});
const env = { SCHEDULED_CONTENT_BRIDGE_TOKEN: 't', BUFFER_API_KEY: 'k', NOW, BASE_URL: BASE };

function site({ mp4 = true, rows = {} } = {}) {
  const writes = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (u.pathname.startsWith('/api/social/video/')) return mp4 ? new Response(new Uint8Array([1, 2, 3, 4]), { status: init.headers?.Range ? 206 : 200 }) : new Response('{}', { status: 404 });
    if (u.pathname.startsWith('/api/social/image/')) return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 0x11, 8, 8, 0xe0, 6, 0xee, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    if (init.method === 'POST') {
      writes.push(JSON.parse(init.body));
      return json(201, { ok: true });
    }
    return json(200, { ok: true, rows: rows[u.searchParams.get('post_id')] ?? [] });
  };
  return { fetchImpl, writes };
}

function buffer({ reelError } = {}) {
  const calls = [];
  return {
    calls,
    callTool: async (name, args) => {
      calls.push({ name, args });
      if (name === 'create_post') {
        if (args.metadata?.facebook?.type === 'reel' && reelError) throw new Error(reelError);
        return { id: BUF };
      }
      return { post: { id: BUF, status: 'sent', sentAt: '2026-12-10T15:04:04.649Z', assets: [{ video: { width: 1080, height: 1920 } }] } };
    },
  };
}
const types = (client) => client.calls.filter((c) => c.name === 'create_post').map((c) => c.args.metadata.facebook.type);
const runWith = (over, s, client, reels = [reel()]) => run({ ...env, ...over }, { fetch: s.fetchImpl, client, queue, reelQueue: { reels } });

describe('Facebook reels through Buffer (#6295)', () => {
  it('builds a send-now Buffer Facebook reel with the MP4 address and the caption', () => {
    const args = buildFacebookReelArgs(reel(), 'c1', BASE);
    expect(args).toMatchObject({ channelId: 'c1', schedulingType: 'automatic', mode: 'shareNow', text: reel().caption });
    expect(args.assets).toEqual([{ video: { url: `${BASE}/api/social/video/${REEL_ID}` } }]);
    expect(args.metadata).toEqual({ facebook: { type: 'reel' } });
  });

  it('dry run sends nothing and writes nothing', async () => {
    const s = site();
    const client = buffer();
    const r = await runWith({}, s, client);
    expect(r.mode).toBe('dry-run');
    expect(r.skipped.find((x) => x.id === REEL_ID)).toMatchObject({ reason: 'dry run' });
    expect(r.skipped.find((x) => x.id === REEL_ID).would_post.channelId).toBe(FACEBOOK_CHANNEL_ID);
    expect(client.calls).toEqual([]);
    expect(s.writes).toEqual([]);
  });

  it('posts the reel once, writes the <reel id> row, and replace skips the photo post', async () => {
    const s = site();
    const client = buffer();
    const r = await runWith({ APPLY: 'true' }, s, client);
    expect(r.failed).toEqual([]);
    expect(types(client)).toEqual(['reel']);
    expect(r.posted).toEqual([{ id: REEL_ID, platform_post_id: BUF, kind: 'reel' }]);
    expect(s.writes[0]).toMatchObject({ post_id: REEL_ID, platform: 'facebook', status: 'posted', platform_post_id: BUF });
    expect(r.skipped.find((x) => x.id === PHOTO)).toMatchObject({ reason: 'replaced by the reel' });
  });

  it('keeps the photo post alongside the reel when photo_post is also', async () => {
    const client = buffer();
    await runWith({ APPLY: 'true' }, site(), client, [reel({ photo_post: 'also' })]);
    expect(types(client)).toEqual(['reel', 'post']);
  });

  it('does not send a reel twice, and the photo stays replaced', async () => {
    const client = buffer();
    const s = site({ rows: { [REEL_ID]: [{ platform: 'facebook', status: 'posted' }] } });
    const r = await runWith({ APPLY: 'true' }, s, client);
    expect(client.calls).toEqual([]);
    expect(r.skipped.map((x) => x.reason)).toEqual(['already posted', 'replaced by the reel']);
  });

  it('with no MP4 the reel is not sent and the photo post goes out (the fallback)', async () => {
    const client = buffer();
    const r = await runWith({ APPLY: 'true' }, site({ mp4: false }), client);
    expect(types(client)).toEqual(['post']);
    expect(r.posted.map((p) => p.id)).toEqual([PHOTO]);
  });

  it('when Buffer rejects the reel, records a failed row and the photo post goes out in the same pass', async () => {
    const s = site();
    const client = buffer({ reelError: 'video too long' });
    const r = await runWith({ APPLY: 'true' }, s, client);
    expect(types(client)).toEqual(['reel', 'post']);
    expect(s.writes[0]).toMatchObject({ post_id: REEL_ID, platform: 'facebook', status: 'failed' });
    expect(r.posted.map((p) => p.id)).toEqual([PHOTO]);
    expect(r.failed).toEqual([]);
  });

  it('does not send the reel when the photo fallback already went out', async () => {
    const client = buffer();
    const s = site({ rows: { [PHOTO]: [{ platform: 'facebook', status: 'posted' }] } });
    const r = await runWith({ APPLY: 'true' }, s, client);
    expect(client.calls.filter((c) => c.name === 'create_post')).toEqual([]);
    expect(r.skipped.find((x) => x.id === REEL_ID)).toMatchObject({ reason: 'photo fallback already sent' });
  });

  it('ignores a reel that does not list Facebook', async () => {
    const client = buffer();
    await runWith({ APPLY: 'true' }, site(), client, [reel({ platforms: ['instagram', 'x'] })]);
    expect(types(client)).toEqual(['post']);
  });
});
