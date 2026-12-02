// @vitest-environment node
// #5605: the video route streams only social-reels/<reel id>.mp4 for an approved, due reel.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { onRequestGet as videoGet } from '../functions/api/social/video/[id]';
import {
  isReelPublished,
  reelVideoObjectKey,
  setReelQueueForTests,
  type SocialReel,
} from '../functions/_lib/social-reel-queue';

const REEL_ID = '2026-12-10-reel';
const PHOTO_IDS = [901, 902, 903, 904, 905, 906, 907, 908, 909, 910];

function fixtureReel(overrides: Partial<SocialReel> = {}): SocialReel {
  return {
    id: REEL_ID,
    publish_at: '2026-12-10T10:00:00-05:00',
    theme: 'test',
    caption: 'caption — Lou Gehrig Fan Club',
    photo_ids: PHOTO_IDS,
    alt_texts: PHOTO_IDS.map((id) => `alt ${id}`),
    seconds_per_photo: 3,
    platforms: ['facebook', 'instagram', 'x'],
    photo_post: 'also',
    status: 'approved',
    ...overrides,
  };
}

// No signing keys: signB2Url leaves the backblazeb2.com object URL unchanged (same pattern as the image route tests).
const b2Env = {
  B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
  B2_BUCKET: 'LouGehrigFanClub',
};

describe('social video route (#5605)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setReelQueueForTests({ reels: [fixtureReel()] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setReelQueueForTests(null);
  });

  const call = (id: string, headers: HeadersInit = {}) =>
    videoGet({
      request: new Request(`https://example.test/api/social/video/${id}`, { headers }),
      env: b2Env,
      params: { id },
    });

  it('is published only after its time and only when approved', () => {
    const reel = fixtureReel();
    expect(isReelPublished(reel, Date.parse('2026-12-10T14:59:59Z'))).toBe(false);
    expect(isReelPublished(reel, Date.parse('2026-12-10T15:00:00Z'))).toBe(true);
    expect(isReelPublished({ ...reel, status: 'draft' }, Date.parse('2026-12-11T00:00:00Z'))).toBe(false);
  });

  it('returns 404 for unknown, draft, or not-yet-due reels', async () => {
    vi.setSystemTime(new Date('2026-12-10T14:00:00Z'));
    expect((await call(REEL_ID)).status).toBe(404);
    expect((await call('not-a-reel')).status).toBe(404);

    setReelQueueForTests({ reels: [fixtureReel({ status: 'draft' })] });
    vi.setSystemTime(new Date('2026-12-10T16:00:00Z'));
    expect((await call(REEL_ID)).status).toBe(404);
  });

  it('streams the MP4 for an approved due reel with video headers', async () => {
    vi.setSystemTime(new Date('2026-12-10T15:01:00Z'));
    const fetchMock = vi.fn(async () =>
      new Response('MP4BYTES', {
        status: 200,
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': '8', 'Accept-Ranges': 'bytes' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const ok = await call(REEL_ID);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Content-Type')).toBe('video/mp4');
    expect(ok.headers.get('Accept-Ranges')).toBe('bytes');
    expect(ok.headers.get('Content-Length')).toBe('8');
    expect(ok.headers.get('Cache-Control')).toBe('no-store');
    expect(await ok.text()).toBe('MP4BYTES');

    const signedUrl = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(signedUrl).toContain(reelVideoObjectKey(REEL_ID));
    expect(signedUrl).not.toContain('photos/');
    expect(signedUrl).not.toContain('other-object');
  });

  it('answers a Range request with 206 and Content-Range', async () => {
    vi.setSystemTime(new Date('2026-12-10T15:01:00Z'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const hdrs = new Headers(init?.headers as HeadersInit | undefined);
        expect(hdrs.get('Range')).toBe('bytes=0-3');
        return new Response('MP4B', {
          status: 206,
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Length': '4',
            'Content-Range': 'bytes 0-3/8',
            'Accept-Ranges': 'bytes',
          },
        });
      }),
    );

    const res = await call(REEL_ID, { Range: 'bytes=0-3' });
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 0-3/8');
    expect(await res.text()).toBe('MP4B');
  });

  it('returns 404 when the object is missing upstream', async () => {
    vi.setSystemTime(new Date('2026-12-10T15:01:00Z'));
    vi.stubGlobal('fetch', vi.fn(async () => new Response('missing', { status: 404 })));
    expect((await call(REEL_ID)).status).toBe(404);
  });

  it('cannot reach any other object in the bucket', async () => {
    expect(reelVideoObjectKey(REEL_ID)).toBe(`social-reels/${REEL_ID}.mp4`);
    expect(reelVideoObjectKey('../secrets')).toBe('social-reels/../secrets.mp4');
    // Lookup is by exact reel id from the queue; a path-like id is never found.
    vi.setSystemTime(new Date('2026-12-10T15:01:00Z'));
    expect((await call('../secrets')).status).toBe(404);
    expect((await call('social-reels/other.mp4')).status).toBe(404);
  });
});
