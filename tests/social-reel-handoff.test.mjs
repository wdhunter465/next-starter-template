import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildReelIssue, reelLabel, run as dispatch } from '../scripts/ops/social-post-dispatch.mjs';
import { validateEvidenceRecord } from '../scripts/ops/social-evidence.mjs';
import { buildReelCreatePostArgs, reelAsPost, reelIsReady, run as sendX, selectReadyReels } from '../scripts/ops/social-post-x.mjs';

const real = JSON.parse(readFileSync('data/social-post-queue.json', 'utf8'));
const calendar = JSON.parse(readFileSync('data/social-messaging-calendar.json', 'utf8'));
const BASE = 'https://x.test';
const NOW = '2026-12-10T15:30:00Z';
const THURSDAY_PHOTO = '2026-12-10-daily';

// The real queue has five cleared photos; a reel needs ten, so the tests add five more ids (not photos anyone posts).
const queue = { ...real, rights_cleared_photo_ids: [...real.rights_cleared_photo_ids, 901, 902, 903, 904, 905] };
const photoIds = queue.rights_cleared_photo_ids.slice(0, 10);

const reel = (over = {}) => ({
  id: '2026-12-10-reel',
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

/** A fake website and GitHub. `mp4` says whether /api/social/video answers; `rows` are ledger rows by post id. */
function world({ mp4 = true, rows = {}, githubFails = false } = {}) {
  const issues = [];
  const ledger = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (u.pathname.startsWith('/api/social/video/')) {
      return mp4 ? new Response(new Uint8Array([1, 2, 3, 4]), { status: init.headers?.Range ? 206 : 200 }) : new Response('{}', { status: 404 });
    }
    if (u.pathname.startsWith('/api/social/image/')) return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    if (u.pathname === '/api/social/ledger') {
      if (init.method === 'POST') {
        ledger.push(JSON.parse(init.body));
        return json(201, { ok: true });
      }
      return json(200, { ok: true, rows: rows[u.searchParams.get('post_id')] ?? [] });
    }
    if (u.hostname === 'api.github.com') {
      if (githubFails) return json(500, {});
      if (init.method === 'POST') {
        const issue = { number: 200 + issues.length, ...JSON.parse(init.body) };
        issues.push(issue);
        return json(201, issue);
      }
      return json(200, []);
    }
    return json(404, {});
  };
  return { fetchImpl, issues, ledger };
}

const dispatchEnv = { SCHEDULED_CONTENT_BRIDGE_TOKEN: 't', GITHUB_TOKEN: 'g', GITHUB_REPOSITORY: 'o/r', APPLY: 'true', NOW, BASE_URL: BASE };
const xEnv = { SCHEDULED_CONTENT_BRIDGE_TOKEN: 't', BUFFER_API_KEY: 'k', APPLY: 'true', NOW, BASE_URL: BASE };

describe('reel hand-off to the video Zaps', () => {
  it('builds the Issue: title the video address, body the caption, its own label', () => {
    const issue = buildReelIssue(reel(), 'facebook', BASE);
    expect(issue.title).toBe(`${BASE}/api/social/video/2026-12-10-reel`);
    expect(issue.body).toBe(reel().caption);
    expect(issue.labels).toEqual(['social-post', 'social:facebook-reel', 'team:operations', 'area:social']);
    expect(reelLabel('instagram')).toBe('social:instagram-reel');
  });

  it('a ready reel opens the Facebook and Instagram reel Issues and records <reel id> rows; replace skips the photo Issues', async () => {
    const w = world();
    const r = await dispatch(dispatchEnv, { fetch: w.fetchImpl, queue, calendar, reelQueue: { reels: [reel()] } });
    expect(r.failed).toEqual([]);
    expect(w.issues.map((i) => i.labels[1])).toEqual(['social:facebook-reel', 'social:instagram-reel']);
    expect(w.ledger.map((l) => [l.post_id, l.platform, l.status])).toEqual([
      ['2026-12-10-reel', 'facebook', 'handed_off'],
      ['2026-12-10-reel', 'instagram', 'handed_off'],
    ]);
    expect(r.skipped.filter((s) => s.id === THURSDAY_PHOTO).map((s) => s.reason)).toEqual(['replaced by the reel', 'replaced by the reel']);
  });

  it('also keeps the photo Issues alongside the reel Issues', async () => {
    const w = world();
    await dispatch(dispatchEnv, { fetch: w.fetchImpl, queue, calendar, reelQueue: { reels: [reel({ photo_post: 'also' })] } });
    expect(w.issues.map((i) => i.labels[1])).toEqual(['social:facebook-reel', 'social:instagram-reel', 'social:facebook', 'social:instagram']);
  });

  it('with no MP4 the photo Issues open as before and no reel Issue opens (the fallback)', async () => {
    const w = world({ mp4: false });
    await dispatch(dispatchEnv, { fetch: w.fetchImpl, queue, calendar, reelQueue: { reels: [reel()] } });
    expect(w.issues.map((i) => i.labels[1])).toEqual(['social:facebook', 'social:instagram']);
  });

  it('a draft reel or a reel not yet due changes nothing', async () => {
    for (const r of [reel({ status: 'draft' }), reel({ publish_at: '2026-12-17T10:00:00-05:00', id: '2026-12-17-reel' })]) {
      const w = world();
      await dispatch(dispatchEnv, { fetch: w.fetchImpl, queue, calendar, reelQueue: { reels: [r] } });
      expect(w.issues.map((i) => i.labels[1])).toEqual(['social:facebook', 'social:instagram']);
    }
  });

  it('a platform the reel does not list keeps its photo Issue', async () => {
    const w = world();
    await dispatch(dispatchEnv, { fetch: w.fetchImpl, queue, calendar, reelQueue: { reels: [reel({ platforms: ['instagram', 'x'] })] } });
    expect(w.issues.map((i) => i.labels[1])).toEqual(['social:instagram-reel', 'social:facebook']);
  });

  it('a rerun opens nothing twice, and the photo stays replaced', async () => {
    const w = world({ rows: { '2026-12-10-reel': [{ platform: 'facebook', status: 'handed_off' }, { platform: 'instagram', status: 'handed_off' }] } });
    const r = await dispatch(dispatchEnv, { fetch: w.fetchImpl, queue, calendar, reelQueue: { reels: [reel()] } });
    expect(w.issues).toEqual([]);
    expect(r.skipped.filter((s) => s.id === THURSDAY_PHOTO).map((s) => s.reason)).toEqual(['replaced by the reel', 'replaced by the reel']);
  });

  it('a reel is not handed off when the photo already went out (never both under replace)', async () => {
    const w = world({ rows: { [THURSDAY_PHOTO]: [{ platform: 'facebook', status: 'handed_off' }, { platform: 'instagram', status: 'handed_off' }] } });
    const r = await dispatch(dispatchEnv, { fetch: w.fetchImpl, queue, calendar, reelQueue: { reels: [reel()] } });
    expect(w.issues).toEqual([]);
    expect(r.skipped.filter((s) => s.id === '2026-12-10-reel').map((s) => s.reason)).toEqual(['photo already handed off', 'photo already handed off']);
  });

  it('dry run opens nothing and writes nothing', async () => {
    const w = world();
    const r = await dispatch({ ...dispatchEnv, APPLY: 'false' }, { fetch: w.fetchImpl, queue, calendar, reelQueue: { reels: [reel()] } });
    expect(w.issues).toEqual([]);
    expect(w.ledger).toEqual([]);
    expect(r.skipped.filter((s) => s.id === '2026-12-10-reel').map((s) => s.reason)).toEqual(['dry run', 'dry run']);
  });

  it('a GitHub failure on the reel is reported, and the photo Issue is still attempted (never neither)', async () => {
    const w = world({ githubFails: true });
    const r = await dispatch(dispatchEnv, { fetch: w.fetchImpl, queue, calendar, reelQueue: { reels: [reel()] } });
    expect(r.failed.map((f) => f.id)).toContain('2026-12-10-reel');
    expect(r.failed.map((f) => f.id)).toContain(THURSDAY_PHOTO);
  });

  it('an invalid reel queue stops the run with a clear message', async () => {
    const w = world();
    await expect(dispatch(dispatchEnv, { fetch: w.fetchImpl, queue, calendar, reelQueue: { reels: [reel({ photo_ids: [1, 2] })] } })).rejects.toThrow(/reel queue is invalid/);
  });
});

describe('reel readiness', () => {
  it('asks for one byte and accepts 200 or 206 only', async () => {
    expect(await reelIsReady(world().fetchImpl, BASE, reel())).toBe(true);
    expect(await reelIsReady(world({ mp4: false }).fetchImpl, BASE, reel())).toBe(false);
    expect(await reelIsReady(async () => { throw new Error('down'); }, BASE, reel())).toBe(false);
  });

  it('selects an approved, due reel that lists the platform and has its MP4', async () => {
    const args = { queue, now: Date.parse(NOW), baseUrl: BASE };
    expect((await selectReadyReels({ ...args, reelQueue: { reels: [reel()] }, platform: 'x', fetchImpl: world().fetchImpl })).map((r) => r.id)).toEqual(['2026-12-10-reel']);
    expect(await selectReadyReels({ ...args, reelQueue: { reels: [reel()] }, platform: 'x', fetchImpl: world({ mp4: false }).fetchImpl })).toEqual([]);
    expect(await selectReadyReels({ ...args, reelQueue: { reels: [reel({ platforms: ['facebook'] })] }, platform: 'x', fetchImpl: world().fetchImpl })).toEqual([]);
  });
});

describe('reel video on X', () => {
  // #5318: sendX reads Buffer back via get_post after create_post. Tests inject a no-op sleep
  // and treat get_post as an immediate `sent` (or pass through create errors) so call counts
  // stay about create_post only where the assertion cares about assets.
  const sleep = async () => {};
  const createCalls = (calls) => calls.filter((c) => (c.name ?? 'create_post') === 'create_post' || c.assets);
  const okClient = (calls) => ({
    callTool: async (name, args) => {
      if (name === 'get_post') return { status: 'sent', id: args.postId };
      calls.push({ name, args });
      return { id: `buf-${calls.length}` };
    },
  });

  it('builds a Buffer post with the video asset and the caption', () => {
    const args = buildReelCreatePostArgs(reel(), 'c1', BASE);
    expect(args).toMatchObject({ channelId: 'c1', mode: 'shareNow', text: reel().caption });
    expect(args.assets).toEqual([{ video: { url: `${BASE}/api/social/video/2026-12-10-reel` } }]);
  });

  it('sends the video, records <reel id> posted on x, and skips the photo under replace (never both)', async () => {
    const calls = [];
    const w = world();
    const r = await sendX(xEnv, { fetch: w.fetchImpl, queue, client: okClient(calls), sleep, reelQueue: { reels: [reel()] } });
    expect(r.failed).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0].args.assets[0]).toHaveProperty('video');
    expect(w.ledger).toEqual([{ post_id: '2026-12-10-reel', platform: 'x', status: 'posted', platform_post_id: 'buf-1' }]);
    expect(r.skipped.find((s) => s.id === THURSDAY_PHOTO)?.reason).toBe('replaced by the reel');
  });

  it('under also, sends the video and the photo', async () => {
    const calls = [];
    const w = world();
    await sendX(xEnv, { fetch: w.fetchImpl, queue, client: okClient(calls), sleep, reelQueue: { reels: [reel({ photo_post: 'also' })] } });
    expect(calls.map((c) => Object.keys(c.args.assets[0])[0])).toEqual(['video', 'image']);
  });

  it('when Buffer rejects the video the photo goes out in the same pass (never neither)', async () => {
    const calls = [];
    const client = {
      callTool: async (name, args) => {
        if (name === 'get_post') return { status: 'sent', id: args.postId };
        calls.push(args);
        if (args.assets[0].video) throw new Error('video too long');
        return { id: 'buf-photo' };
      },
    };
    const w = world();
    const r = await sendX(xEnv, { fetch: w.fetchImpl, queue, client, sleep, reelQueue: { reels: [reel()] } });
    expect(createCalls(calls).map((a) => Object.keys(a.assets[0])[0])).toEqual(['video', 'image']);
    expect(r.failed).toEqual([]);
    expect(w.ledger.map((l) => [l.post_id, l.status])).toEqual([['2026-12-10-reel', 'failed'], [THURSDAY_PHOTO, 'posted']]);
  });

  it('a result carrying an error counts as a rejection', async () => {
    const calls = [];
    const client = {
      callTool: async (name, args) => {
        if (name === 'get_post') return { status: 'sent', id: args.postId };
        calls.push(args);
        return args.assets[0].video ? { error: { message: 'bad video' } } : { id: 'buf-photo' };
      },
    };
    const w = world();
    await sendX(xEnv, { fetch: w.fetchImpl, queue, client, sleep, reelQueue: { reels: [reel()] } });
    expect(createCalls(calls)).toHaveLength(2);
  });

  it('with no MP4 only the photo is sent', async () => {
    const calls = [];
    const w = world({ mp4: false });
    await sendX(xEnv, { fetch: w.fetchImpl, queue, client: okClient(calls), sleep, reelQueue: { reels: [reel()] } });
    expect(calls.map((c) => Object.keys(c.args.assets[0])[0])).toEqual(['image']);
  });

  it('a rerun sends nothing twice: video already posted, photo stays replaced', async () => {
    const calls = [];
    const w = world({ rows: { '2026-12-10-reel': [{ platform: 'x', status: 'posted' }] } });
    const r = await sendX(xEnv, { fetch: w.fetchImpl, queue, client: okClient(calls), sleep, reelQueue: { reels: [reel()] } });
    expect(calls).toEqual([]);
    expect(r.skipped.map((s) => s.reason)).toEqual(['already posted', 'replaced by the reel']);
  });

  it('after a photo fallback, a rerun does not send the video as well (never both)', async () => {
    const calls = [];
    const w = world({ rows: { '2026-12-10-reel': [{ platform: 'x', status: 'failed' }], [THURSDAY_PHOTO]: [{ platform: 'x', status: 'posted' }] } });
    const r = await sendX(xEnv, { fetch: w.fetchImpl, queue, client: okClient(calls), sleep, reelQueue: { reels: [reel()] } });
    expect(calls).toEqual([]);
    expect(r.skipped.map((s) => s.reason)).toContain('photo fallback already sent');
  });

  it('dry run sends nothing and writes nothing', async () => {
    const calls = [];
    const w = world();
    const r = await sendX({ ...xEnv, APPLY: 'false' }, { fetch: w.fetchImpl, queue, client: okClient(calls), reelQueue: { reels: [reel()] } });
    expect(calls).toEqual([]);
    expect(w.ledger).toEqual([]);
    expect(r.skipped.find((s) => s.id === '2026-12-10-reel')).toMatchObject({ reason: 'dry run' });
  });

  it('writes a valid evidence record carrying the video address, size and sha256', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reel-evidence-'));
    try {
      const w = world();
      const client = { callTool: async (name) => (name === 'get_post' ? { post: { status: 'sent', sentAt: '2026-12-10T15:01:00Z' } } : { id: 'buf-1' }) };
      const r = await sendX({ ...xEnv, AUDIT_DIR: dir }, { fetch: w.fetchImpl, queue, client, reelQueue: { reels: [reel()] }, sleep: async () => {} });
      expect(r.failed).toEqual([]);
      const day = JSON.parse(readFileSync(join(dir, 'data/social-audit/2026/12/2026-12-10.json'), 'utf8'));
      const record = day.records.find((x) => x.post_id === '2026-12-10-reel');
      expect(validateEvidenceRecord(record)).toEqual([]);
      expect(record.platform).toBe('x');
      expect(record.photo).toMatchObject({ variant: 'reel-video', image_url: `${BASE}/api/social/video/2026-12-10-reel`, image_bytes: 4, width: 1080, height: 1920 });
      expect(record.photo.image_sha256).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('maps a reel to the post shape the ledger and evidence code use', () => {
    expect(reelAsPost(reel())).toMatchObject({ id: '2026-12-10-reel', text: reel().caption, photo_id: photoIds[0] });
  });
});
