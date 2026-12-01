import { describe, expect, it } from 'vitest';
import {
  CROSSFADE_SECONDS, FRAME_HEIGHT, FRAME_WIDTH, MAX_BYTES, buildFfmpegArgs, buildFilterGraph, fetchSources, fitInside, reelDurationSeconds,
  reelObjectKey, run,
} from '../scripts/ops/social-reel-render.mjs';

const FOOTER = 'Explore his story with the Lou Gehrig Fan Club:\nhttps://lougehrigfanclub.com';
const postQueue = { footer_required: FOOTER, lateness_hours: 4, rights_cleared_photo_ids: [101, 102, 103, 104, 105, 106, 107, 108, 109, 110], held_photo_ids: [] };
const REEL_ID = '2026-12-10-reel';
const reel = (over = {}) => ({
  id: REEL_ID,
  publish_at: '2026-12-10T10:00:00-05:00',
  theme: 'Gehrig by season',
  caption: `Ten photos.\n\n${FOOTER}`,
  photo_ids: [101, 102, 103, 104, 105, 106, 107, 108, 109, 110],
  alt_texts: Array.from({ length: 10 }, (_, i) => `Alt ${i + 1}`),
  seconds_per_photo: 3,
  platforms: ['facebook', 'instagram', 'x'],
  photo_post: 'also',
  status: 'approved',
  ...over,
});
const env = { SCHEDULED_CONTENT_BRIDGE_TOKEN: 't', B2_BUCKET: 'bucket', B2_ENDPOINT: 'https://s3.example.test', OUT_DIR: '/tmp/reels-test', NOW: '2026-12-09T12:00:00Z' };
const sources = (n = 10) => ({ ok: true, reel_id: REEL_ID, photos: Array.from({ length: n }, (_, i) => ({ photo_id: 101 + i, key: `photos/p${i + 1}.jpg`, alt_text: `Alt ${i + 1}` })) });

function world({ sourcesResponse = { status: 200, body: sources() }, existing = false, bytes = 4_000_000 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ kind: 'fetch', url: String(url), auth: init?.headers?.Authorization });
    return new Response(JSON.stringify(sourcesResponse.body), { status: sourcesResponse.status, headers: { 'content-type': 'application/json' } });
  };
  const exec = (cmd, args) => {
    calls.push({ kind: 'exec', cmd, args });
    if (cmd === 'aws' && args[0] === 's3api' && !existing) throw new Error('Not Found');
    return Buffer.alloc(0);
  };
  return {
    calls,
    deps: {
      fetch: fetchImpl, exec, reelQueue: { reels: [reel()] }, postQueue,
      write: () => {}, mkdir: () => {}, readFile: () => Buffer.from('photo'), frame: async () => Buffer.from('frame'), sizeOf: () => bytes,
    },
  };
}
const execCalls = (w) => w.calls.filter((c) => c.kind === 'exec');

describe('frame layout and timing', () => {
  it('fits a photo inside 1080 x 1920 without cropping and centres it', () => {
    expect(fitInside(2272, 1774)).toMatchObject({ width: 1080, height: 843, left: 0, padded: true });
    expect(fitInside(1774, 2272)).toMatchObject({ width: 1080, height: 1383, padded: true });
    expect(fitInside(1080, 1920)).toMatchObject({ width: 1080, height: 1920, left: 0, top: 0, padded: false });
    const f = fitInside(2000, 2000);
    expect(f.left * 2 + f.width).toBe(FRAME_WIDTH);
    expect(f.top * 2 + f.height).toBeLessThanOrEqual(FRAME_HEIGHT);
  });

  it('computes the length from the photos and the crossfade', () => {
    expect(reelDurationSeconds(10, 3, 0.5)).toBe(25.5);
    expect(reelDurationSeconds(10, 4)).toBe(10 * 4 - 9 * CROSSFADE_SECONDS);
  });

  it('chains one crossfade between each pair, offset by the shortened length of the photos before it', () => {
    const graph = buildFilterGraph(10, 3, 0.5);
    expect(graph.split(';').filter((p) => p.includes('xfade'))).toHaveLength(9);
    expect(graph).toContain('[0:v][1:v]xfade=transition=fade:duration=0.5:offset=2.5[x1]');
    expect(graph).toContain('[x1][2:v]xfade=transition=fade:duration=0.5:offset=5[x2]');
    expect(graph).toContain('[x8][9:v]xfade=transition=fade:duration=0.5:offset=22.5[x]');
    expect(graph.endsWith('[x]format=yuv420p[v]')).toBe(true);
  });
});

describe('ffmpeg arguments', () => {
  const frames = Array.from({ length: 10 }, (_, i) => `/tmp/f${i}.jpg`);
  const args = buildFfmpegArgs({ frames, seconds: 3, out: '/tmp/out.mp4' });

  it('loops each frame for its seconds, adds a silent audio track and maps both', () => {
    expect(args.filter((a) => a === '-loop')).toHaveLength(10);
    expect(args.join(' ')).toContain('-loop 1 -t 3 -i /tmp/f0.jpg');
    expect(args.join(' ')).toContain('anullsrc=channel_layout=stereo:sample_rate=44100');
    expect(args.join(' ')).toContain('-map [v] -map 10:a');
  });

  it('writes vertical-friendly H.264 with AAC, 30 fps, the moov atom first, and the right length', () => {
    const line = args.join(' ');
    expect(line).toContain('-c:v libx264');
    expect(line).toContain('-pix_fmt yuv420p');
    expect(line).toContain('-c:a aac');
    expect(line).toContain('-r 30');
    expect(line).toContain('-movflags +faststart');
    expect(line).toContain('-t 25.5');
    expect(args.at(-1)).toBe('/tmp/out.mp4');
  });
});

describe('sources route', () => {
  const res = (status, body) => async () => new Response(JSON.stringify(body), { status });
  it('returns the photos on 200 and sends the bridge token', async () => {
    let seen;
    const photos = await fetchSources(async (url, init) => ((seen = { url, init }), new Response(JSON.stringify(sources()), { status: 200 })), 'https://x.test', 'tok', REEL_ID);
    expect(photos).toHaveLength(10);
    expect(seen.url).toBe(`https://x.test/api/social/reel-sources/${REEL_ID}`);
    expect(seen.init.headers.Authorization).toBe('Bearer tok');
  });

  it('turns a refusal into a readable message', async () => {
    await expect(fetchSources(res(409, { photo_id: 104 }), 'https://x.test', 't', REEL_ID)).rejects.toThrow('photo 104 is no longer rights-cleared');
    await expect(fetchSources(res(404, {}), 'https://x.test', 't', REEL_ID)).rejects.toThrow('not approved, or outside the window');
    await expect(fetchSources(res(401, {}), 'https://x.test', 't', REEL_ID)).rejects.toThrow('refused the bridge token');
    await expect(fetchSources(res(500, {}), 'https://x.test', 't', REEL_ID)).rejects.toThrow('answered 500');
  });
});

describe('the render job', () => {
  it('dry run builds the video but uploads nothing', async () => {
    const w = world();
    const report = await run({ ...env, APPLY: 'false' }, w.deps);
    expect(report.failed).toEqual([]);
    expect(report.rendered).toHaveLength(1);
    expect(report.rendered[0]).toMatchObject({ id: REEL_ID, uploaded: false, seconds: 25.5 });
    const downloads = execCalls(w).filter((c) => c.cmd === 'aws' && c.args[0] === 's3' && c.args[1] === 'cp');
    expect(downloads).toHaveLength(10);
    expect(downloads.every((c) => c.args[2].startsWith('s3://bucket/photos/'))).toBe(true);
    expect(execCalls(w).filter((c) => c.cmd === 'ffmpeg')).toHaveLength(1);
    expect(execCalls(w).some((c) => c.args.includes(`s3://bucket/${reelObjectKey(REEL_ID)}`))).toBe(false);
  });

  it('apply uploads the MP4 once to social-reels/<id>.mp4 with the video content type', async () => {
    const w = world();
    const report = await run({ ...env, APPLY: 'true' }, w.deps);
    expect(report.rendered[0]).toMatchObject({ uploaded: true, key: `social-reels/${REEL_ID}.mp4` });
    const uploads = execCalls(w).filter((c) => c.cmd === 'aws' && c.args[1] === 'cp' && c.args[3] === `s3://bucket/social-reels/${REEL_ID}.mp4`);
    expect(uploads).toHaveLength(1);
    expect(uploads[0].args).toContain('video/mp4');
  });

  it('never overwrites: an existing object is skipped before anything is built', async () => {
    const w = world({ existing: true });
    const report = await run({ ...env, APPLY: 'true' }, w.deps);
    expect(report.existing).toEqual([{ id: REEL_ID, key: `social-reels/${REEL_ID}.mp4` }]);
    expect(report.rendered).toEqual([]);
    expect(execCalls(w).some((c) => c.cmd === 'ffmpeg')).toBe(false);
    expect(w.calls.some((c) => c.kind === 'fetch')).toBe(false);
  });

  it('builds and uploads nothing when a photo is no longer rights-cleared', async () => {
    const w = world({ sourcesResponse: { status: 409, body: { ok: false, error: 'photo not rights-cleared', photo_id: 105 } } });
    const report = await run({ ...env, APPLY: 'true' }, w.deps);
    expect(report.failed[0].error).toContain('photo 105 is no longer rights-cleared');
    expect(report.rendered).toEqual([]);
    expect(execCalls(w).some((c) => c.cmd === 'ffmpeg')).toBe(false);
    expect(execCalls(w).some((c) => c.args.some((a) => String(a).includes('social-reels/')) && c.args[1] === 'cp')).toBe(false);
  });

  it('does not upload a file over the size limit', async () => {
    const w = world({ bytes: MAX_BYTES + 1 });
    const report = await run({ ...env, APPLY: 'true' }, w.deps);
    expect(report.failed[0].error).toContain('over the');
    expect(execCalls(w).some((c) => c.cmd === 'aws' && c.args[1] === 'cp' && c.args[3]?.includes('social-reels/'))).toBe(false);
  });

  it('refuses a source list that does not match the reel', async () => {
    const w = world({ sourcesResponse: { status: 200, body: sources(7) } });
    const report = await run({ ...env, APPLY: 'true' }, w.deps);
    expect(report.failed[0].error).toContain('returned 7 photos');
  });

  it('only considers approved reels due in the window, and honours REEL_ID', async () => {
    const w = world();
    w.deps.reelQueue = { reels: [reel(), reel({ id: '2026-12-17-reel', publish_at: '2026-12-17T10:00:00-05:00' }), reel({ id: '2026-12-24-reel', publish_at: '2026-12-24T10:00:00-05:00', status: 'draft' })] };
    expect((await run({ ...env }, w.deps)).considered).toEqual([REEL_ID]);
    expect((await run({ ...env, REEL_ID: '2026-12-17-reel', NOW: '2026-12-16T12:00:00Z' }, world().deps)).considered).toEqual([]);
  });

  it('does nothing, and needs no secret, when no reel is in the window', async () => {
    const w = world();
    const report = await run({ NOW: '2026-11-01T12:00:00Z' }, w.deps);
    expect(report).toMatchObject({ considered: [], rendered: [], existing: [], failed: [] });
    expect(w.calls).toEqual([]);
  });

  it('stops at once on an invalid reel queue or a missing token', async () => {
    const w = world();
    w.deps.reelQueue = { reels: [reel({ photo_ids: [101] })] };
    await expect(run(env, w.deps)).rejects.toThrow('reel queue is invalid');
    await expect(run({ ...env, SCHEDULED_CONTENT_BRIDGE_TOKEN: '' }, world().deps)).rejects.toThrow('SCHEDULED_CONTENT_BRIDGE_TOKEN is required');
  });
});
