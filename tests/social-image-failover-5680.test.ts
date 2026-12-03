// @vitest-environment node
// #5680: when B2 is unavailable the social image route serves the fan club membership card (the site's own
// static JPEG) instead of a 502, but never in place of its 404 guards.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { onRequestGet as imageGet } from '../functions/api/social/image/[id]';

const POST = '2026-11-09-daily';
const CARD = fs.readFileSync(path.join(process.cwd(), 'public', 'membercard-front.jpg'));
const jpegResponse = () => new Response(CARD, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  const dir = path.join(process.cwd(), 'migrations');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
  }
  const prepare = (sql: string) => {
    const stmt = sqlite.prepare(sql);
    return { bind: (...args: any[]) => ({ async first() { return stmt.get(...args) ?? null; } }) };
  };
  sqlite
    .prepare("INSERT INTO photos (id, url, rights_hold, publication_eligible) VALUES (858, 'https://s3.us-east-005.backblazeb2.com/LouGehrigFanClub/a.jpg', 0, 1)")
    .run();
  return { sqlite, db: { prepare } };
}

/** B2 behaviour comes from `b2`; the site's own card is requested from the same origin path. */
function stubFetch(b2: () => Promise<Response> | Response) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      calls.push(String(url));
      return String(url).includes('backblazeb2.com') ? b2() : jpegResponse();
    }),
  );
  return calls;
}

describe('social image failover to the membership card (#5680)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-09T15:01:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const call = (db: unknown, query = '', env: Record<string, unknown> = {}, id = POST) =>
    imageGet({
      request: new Request(`https://example.test/api/social/image/${id}${query}`),
      env: { DB: db, ...env },
      params: { id },
    });

  const expectFailover = async (res: Response) => {
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(res.headers.get('X-Social-Image')).toBe('failover');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(Buffer.from(await res.arrayBuffer()).equals(CARD)).toBe(true);
  };

  it('the card file is a valid JPEG of the card, 1050 x 600, under 4 MB', () => {
    expect(CARD.subarray(0, 3).toString('hex')).toBe('ffd8ff');
    expect(CARD.length).toBeGreaterThan(10_000);
    expect(CARD.length).toBeLessThan(4 * 1024 * 1024);
    const sof = CARD.indexOf(Buffer.from([0xff, 0xc2])) >= 0 ? CARD.indexOf(Buffer.from([0xff, 0xc2])) : CARD.indexOf(Buffer.from([0xff, 0xc0]));
    expect(sof).toBeGreaterThan(0);
    expect(CARD.readUInt16BE(sof + 5)).toBe(600);
    expect(CARD.readUInt16BE(sof + 7)).toBe(1050);
  });

  it('serves the card when B2 refuses the download (the daily cap), with no-store and the failover header', async () => {
    const { db } = makeDb();
    stubFetch(() => new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 }));
    await expectFailover(await call(db));
  });

  it('serves the card when B2 errors, answers an empty or non-image body, or the fetch throws', async () => {
    const { db } = makeDb();
    stubFetch(() => new Response('oops', { status: 500 }));
    await expectFailover(await call(db));
    vi.unstubAllGlobals();
    stubFetch(() => new Response('<html>cap</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }));
    await expectFailover(await call(db));
    vi.unstubAllGlobals();
    stubFetch(() => {
      throw new Error('network down');
    });
    await expectFailover(await call(db));
  });

  it('fails over for the Instagram and Facebook address forms too', async () => {
    const { db } = makeDb();
    stubFetch(() => new Response('missing', { status: 404 }));
    await expectFailover(await call(db, '?for=instagram'));
    await expectFailover(await call(db, '?for=facebook'));
  });

  it('leaves the normal photo path unchanged when B2 works: no failover header, one-day cache', async () => {
    const { db } = makeDb();
    stubFetch(() => new Response('IMG', { status: 200, headers: { 'Content-Type': 'image/jpeg' } }));
    const res = await call(db);
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Social-Image')).toBeNull();
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=86400');
    expect(await res.text()).toBe('IMG');
  });

  it('keeps every 404 guard: unknown post, not yet published, rights-blocked photo, unknown platform', async () => {
    const { sqlite, db } = makeDb();
    const calls = stubFetch(() => new Response('denied', { status: 403 }));
    expect((await call(db, '', {}, 'not-a-post')).status).toBe(404);
    expect((await call(db, '?for=tiktok')).status).toBe(404);
    sqlite.prepare("UPDATE photos SET rights_status = 'blocked' WHERE id = 858").run();
    expect((await call(db)).status).toBe(404);
    vi.setSystemTime(new Date('2026-11-09T14:00:00Z'));
    expect((await call(makeDb().db)).status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('uses the site static-assets binding when the Pages runtime provides one', async () => {
    const { db } = makeDb();
    stubFetch(() => new Response('denied', { status: 403 }));
    const assets = { fetch: vi.fn(async () => jpegResponse()) };
    await expectFailover(await call(db, '', { ASSETS: assets }));
    expect(assets.fetch).toHaveBeenCalledTimes(1);
  });

  it('answers 502 only when the card itself cannot be loaded', async () => {
    const { db } = makeDb();
    stubFetch(() => new Response('denied', { status: 403 }));
    const assets = { fetch: vi.fn(async () => new Response('gone', { status: 404 })) };
    const res = await call(db, '', { ASSETS: assets });
    expect(res.status).toBe(502);
    expect(res.headers.get('X-Social-Image')).toBeNull();
  });
});
