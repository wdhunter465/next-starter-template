// @vitest-environment node
// #5686: /api/photo-media/<photos.id> serves a stored photo through Cloudflare (B2 <---> Cloudflare <---> browser).

import { afterEach, describe, expect, it, vi } from 'vitest';

import { onRequestGet, PHOTO_MEDIA_CACHE_SECONDS } from '../functions/api/photo-media/[id]';
import { photoMediaUrl } from '../functions/_lib/photo-media-url';

const STORED = 'https://s3.us-east-005.backblazeb2.com/LouGehrigFanClub/LGFC_a.jpg';
const ENV = {
  B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
  B2_BUCKET: 'LouGehrigFanClub',
  B2_KEY_ID: 'keyid',
  B2_APP_KEY: 'appkey',
};

/** A D1 stand-in that records the SQL it was given and answers `first()` from the row table. */
function makeDb(rows: Record<number, { url: string; rights_status?: string }>) {
  const seen: string[] = [];
  return {
    seen,
    db: {
      prepare(sql: string) {
        seen.push(sql);
        return {
          bind: (id: number) => ({
            async first() {
              const row = rows[id];
              if (!row) return null;
              const blocked = ['blocked', 'copyright_restricted'].includes(row.rights_status ?? 'unreviewed');
              return blocked ? null : { url: row.url };
            },
          }),
        };
      },
    },
  };
}

const call = (id: string, db: unknown, env: Record<string, unknown> = ENV, waitUntil?: (p: Promise<unknown>) => void) =>
  onRequestGet({
    request: new Request(`https://www.lougehrigfanclub.com/api/photo-media/${id}`),
    params: { id },
    env: { ...env, DB: db },
    waitUntil,
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('photoMediaUrl (#5686)', () => {
  it('builds the same-origin address from a positive integer id only', () => {
    expect(photoMediaUrl(858)).toBe('/api/photo-media/858');
    expect(photoMediaUrl('42')).toBe('/api/photo-media/42');
    for (const bad of [0, -1, 1.5, 'x', null, undefined, '']) expect(photoMediaUrl(bad)).toBeNull();
  });
});

describe('GET /api/photo-media/<id> (#5686)', () => {
  it('fetches the stored photo from B2 with a signed read and returns the bytes with cache headers', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
      calls.push(String(url));
      return new Response('JPEGBYTES', { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }));
    const { db, seen } = makeDb({ 7: { url: STORED } });
    const res = await call('7', db);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('JPEGBYTES');
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(res.headers.get('Cache-Control')).toBe(`public, max-age=${PHOTO_MEDIA_CACHE_SECONDS}, s-maxage=${PHOTO_MEDIA_CACHE_SECONDS}`);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/LouGehrigFanClub/LGFC_a.jpg');
    expect(calls[0]).toContain('X-Amz-Signature=');
    expect(seen[0]).toContain("NOT IN ('blocked', 'copyright_restricted')"); // the public-display gate
    expect(JSON.stringify([...res.headers])).not.toContain('backblazeb2');
  });

  it('answers 404 for an unknown photo and for a blocked or copyright-restricted one, without calling B2', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { db } = makeDb({ 1: { url: STORED, rights_status: 'blocked' }, 2: { url: STORED, rights_status: 'copyright_restricted' } });
    for (const id of ['1', '2', '99']) {
      const res = await call(id, db);
      expect(res.status, id).toBe(404);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses ids that are not plain positive integers before touching D1 or B2', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { db, seen } = makeDb({});
    for (const id of ['0', '-3', 'abc', '1e3', '12345678901', '7;DROP', '../x']) {
      expect((await call(id, db)).status, id).toBe(400);
    }
    expect(seen).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never returns a B2 address: unsigned or foreign stored addresses are 404, B2 failures are an uncached 502', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { db } = makeDb({ 5: { url: STORED }, 6: { url: 'https://elsewhere.example/a.jpg' } });
    // no B2 secrets: cannot sign, so it fails closed instead of fetching an unsigned address
    expect((await call('5', db, {})).status).toBe(404);
    expect((await call('6', db)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubGlobal('fetch', vi.fn(async () => new Response('<Error>cap</Error>', { status: 403 })));
    const refused = await call('5', db);
    expect(refused.status).toBe(502);
    expect(refused.headers.get('Cache-Control')).toBe('no-store');
    expect(await refused.text()).not.toContain('backblazeb2');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>cap</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })));
    expect((await call('5', db)).status).toBe(502);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    expect((await call('5', db)).status).toBe(502);
  });

  it('puts the photo in the Cloudflare edge cache and serves the next request from it without D1 or B2', async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal('caches', {
      default: {
        match: async (req: Request) => store.get(req.url)?.clone(),
        put: async (req: Request, res: Response) => {
          store.set(req.url, res);
        },
      },
    });
    const fetchMock = vi.fn(async () => new Response('JPEGBYTES', { status: 200, headers: { 'Content-Type': 'image/jpeg' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { db, seen } = makeDb({ 7: { url: STORED } });
    const pending: Promise<unknown>[] = [];
    const first = await call('7', db, ENV, (p) => pending.push(p));
    expect(first.status).toBe(200);
    await Promise.all(pending);
    expect(store.size).toBe(1);

    const second = await call('7', db, ENV, (p) => pending.push(p));
    expect(second.status).toBe(200);
    expect(await second.text()).toBe('JPEGBYTES');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(1);
  });
});
