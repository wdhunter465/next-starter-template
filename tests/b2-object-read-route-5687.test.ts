// @vitest-environment node
// #5687: the token-protected B2 read route for GitHub jobs (B2 <---> Cloudflare <---> GitHub).

import { afterEach, describe, expect, it, vi } from 'vitest';

import { isAllowedKey, onRequestGet } from '../functions/api/ops/b2-object';

const TOKEN = 'bridge-token-value';
const ENV = {
  SCHEDULED_CONTENT_BRIDGE_TOKEN: TOKEN,
  B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
  B2_BUCKET: 'LouGehrigFanClub',
  B2_KEY_ID: 'keyid',
  B2_APP_KEY: 'appkey',
};

const call = (key: string, init: { token?: string | null; range?: string; env?: Record<string, unknown> } = {}) => {
  const headers: Record<string, string> = {};
  if (init.token !== null) headers.Authorization = `Bearer ${init.token ?? TOKEN}`;
  if (init.range) headers.Range = init.range;
  return onRequestGet({
    request: new Request(`https://example.test/api/ops/b2-object?key=${encodeURIComponent(key)}`, { headers }),
    env: { ...ENV, ...(init.env ?? {}) },
  });
};

afterEach(() => vi.unstubAllGlobals());

describe('b2 read route key rules (#5687)', () => {
  it('accepts plain media keys and refuses everything else', () => {
    for (const ok of ['a.jpg', 'LGFC_x/y.JPEG', 'social-variants/instagram/858.jpg', 'social-reels/r1.mp4', 'p.webp', 'p.png']) {
      expect(isAllowedKey(ok), ok).toBe(true);
    }
    for (const bad of [
      '', '/a.jpg', '../a.jpg', 'a/../b.jpg', 'a//b.jpg', './a.jpg', '.hidden/a.jpg', 'a\\b.jpg', 'a.jpg?x=1', 'a.jpg#f',
      'https://evil.test/a.jpg', 'backups/d1.sql', 'notes.txt', 'a.jpg.sql', 'a\u0000.jpg', 'x'.repeat(600) + '.jpg',
    ]) {
      expect(isAllowedKey(bad), bad).toBe(false);
    }
  });
});

describe('GET /api/ops/b2-object (#5687)', () => {
  it('refuses a missing or wrong token and an unconfigured server', async () => {
    expect((await call('a.jpg', { token: null })).status).toBe(401);
    expect((await call('a.jpg', { token: 'nope' })).status).toBe(401);
    expect((await call('a.jpg', { env: { SCHEDULED_CONTENT_BRIDGE_TOKEN: '' } })).status).toBe(503);
  });

  it('refuses keys outside the media rules before any B2 request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect((await call('../secret.jpg')).status).toBe(400);
    expect((await call('backups/db.sql')).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('streams the object from B2 with a signed read and never exposes the address', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
      calls.push(String(url));
      return new Response('JPEGBYTES', { status: 200, headers: { 'Content-Type': 'image/jpeg', 'Content-Length': '9' } });
    }));
    const res = await call('LGFC_x/y.jpg');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('JPEGBYTES');
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('https://s3.us-east-005.backblazeb2.com/LouGehrigFanClub/LGFC_x/y.jpg');
    expect(calls[0]).toContain('X-Amz-Signature=');
    expect(JSON.stringify([...res.headers])).not.toContain('backblazeb2');
  });

  it('passes a single byte range through and returns 206', async () => {
    let seen: Headers | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_u: unknown, init?: RequestInit) => {
      seen = new Headers(init?.headers);
      return new Response('HEAD', { status: 206, headers: { 'Content-Type': 'image/jpeg', 'Content-Range': 'bytes 0-3/900' } });
    }));
    const res = await call('a.jpg', { range: 'bytes=0-3' });
    expect(res.status).toBe(206);
    expect(seen?.get('Range')).toBe('bytes=0-3');
    expect(res.headers.get('Content-Range')).toBe('bytes 0-3/900');
    expect((await call('a.jpg', { range: 'bytes=0-3,5-9' })).status).toBe(416);
  });

  it('maps B2 outcomes to short codes without leaking addresses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 404 })));
    expect((await call('a.jpg')).status).toBe(404);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<Error>cap</Error>', { status: 403 })));
    const refused = await call('a.jpg');
    expect(refused.status).toBe(502);
    const body = await refused.text();
    expect(body).toContain('"b2_status": 403');
    expect(body).not.toContain('backblazeb2');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    expect((await call('a.jpg')).status).toBe(502);
  });
});
