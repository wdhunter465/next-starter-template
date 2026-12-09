import { beforeEach, describe, expect, it, vi } from 'vitest';

import { onRequestPost as adminPhotosCrop } from '../functions/api/admin/photos/crop';
import { onRequestGet as adminPhotosList } from '../functions/api/admin/photos/list';

vi.mock('../functions/_lib/session', () => ({
  requireAdminMember: async () => ({ ok: true, email: 'admin@test.local', status: 200, body: null }),
}));

vi.mock('../functions/_lib/b2-presign', () => ({
  // Must differ from the stored URL so resolveStoredOriginalSize treats it as signed.
  signB2Url: async (_env: unknown, url: string) => `${url}?Authorization=test`,
}));

vi.mock('../functions/_lib/photo-url', () => ({
  normalizePhotoUrl: ({ rawUrl }: { rawUrl: string }) => rawUrl,
}));

/** Minimal PNG IHDR for given width/height. */
function pngWithSize(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes[12] = 0x49;
  bytes[13] = 0x48;
  bytes[14] = 0x44;
  bytes[15] = 0x52;
  bytes[16] = (width >>> 24) & 0xff;
  bytes[17] = (width >>> 16) & 0xff;
  bytes[18] = (width >>> 8) & 0xff;
  bytes[19] = width & 0xff;
  bytes[20] = (height >>> 24) & 0xff;
  bytes[21] = (height >>> 16) & 0xff;
  bytes[22] = (height >>> 8) & 0xff;
  bytes[23] = height & 0xff;
  return bytes;
}

describe('POST /api/admin/photos/crop (#5765 PR2)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(pngWithSize(1668, 2388), {
          status: 206,
          headers: { 'Content-Type': 'image/png' },
        }),
      ),
    );
  });

  function makeDb(row: Record<string, unknown> | null) {
    const state = { row };
    return {
      prepare(sql: string) {
        const bind = (...args: unknown[]) => ({
          async first() {
            if (sql.includes('SELECT id, url, crop_x') || sql.includes('SELECT id, crop_x')) {
              return state.row;
            }
            return null;
          },
          async all() {
            if (sql.includes('sqlite_master')) {
              return { results: [{ name: 'photos' }] };
            }
            return { results: [] };
          },
          async run() {
            if (sql.includes('UPDATE photos') && state.row) {
              if (sql.includes('crop_decision = NULL') && sql.includes('WHERE id = ?')) {
                // Clear binds only id.
                expect(args).toEqual([state.row.id]);
                state.row = {
                  ...state.row,
                  crop_x: null,
                  crop_y: null,
                  crop_w: null,
                  crop_h: null,
                  crop_decision: null,
                  crop_reviewed_at: null,
                };
              } else if (sql.includes('crop_decision')) {
                state.row = {
                  ...state.row,
                  crop_x: args[0],
                  crop_y: args[1],
                  crop_w: args[2],
                  crop_h: args[3],
                  crop_decision: args[4],
                  crop_reviewed_at: args[5],
                };
              }
            }
            return { meta: { changes: 1 } };
          },
        });
        return { bind, first: bind().first, all: bind().all, run: bind().run };
      },
    };
  }

  it('saves a cropped box from insets and rejects a full-frame no-op', async () => {
    const db = makeDb({
      id: 42,
      url: 'https://f000.backblazeb2.com/file/bucket/a.png',
      crop_x: null,
      crop_y: null,
      crop_w: null,
      crop_h: null,
      crop_decision: null,
    });
    const ok = await adminPhotosCrop({
      request: new Request('https://www.lougehrigfanclub.com/api/admin/photos/crop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 42,
          decision: 'cropped',
          insets: { top: 40, right: 0, bottom: 0, left: 0 },
          source_width: 1668,
          source_height: 2388,
        }),
      }),
      env: { DB: db, PUBLIC_B2_BASE_URL: 'https://f000.backblazeb2.com/file/bucket' },
    });
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.decision).toBe('cropped');
    expect(body.crop).toEqual({ x: 0, y: 40, width: 1668, height: 2348 });

    const noop = await adminPhotosCrop({
      request: new Request('https://www.lougehrigfanclub.com/api/admin/photos/crop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 42,
          decision: 'cropped',
          crop: { x: 0, y: 0, width: 1668, height: 2388 },
          source_width: 1668,
          source_height: 2388,
        }),
      }),
      env: { DB: db, PUBLIC_B2_BASE_URL: 'https://f000.backblazeb2.com/file/bucket' },
    });
    expect(noop.status).toBe(400);
  });

  it('rejects client source dimensions that do not match the stored original', async () => {
    const db = makeDb({
      id: 9,
      url: 'https://f000.backblazeb2.com/file/bucket/a.png',
      crop_decision: null,
    });
    const res = await adminPhotosCrop({
      request: new Request('https://www.lougehrigfanclub.com/api/admin/photos/crop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 9,
          decision: 'cropped',
          crop: { x: 0, y: 10, width: 5000, height: 4000 },
          source_width: 5000,
          source_height: 5000,
        }),
      }),
      env: { DB: db, PUBLIC_B2_BASE_URL: 'https://f000.backblazeb2.com/file/bucket' },
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('source_dimension_mismatch');
  });

  it('records none_needed and clears a crop', async () => {
    const db = makeDb({
      id: 7,
      url: 'https://f000.backblazeb2.com/file/bucket/a.png',
      crop_x: 0,
      crop_y: 10,
      crop_w: 100,
      crop_h: 90,
      crop_decision: 'cropped',
      crop_reviewed_at: '2026-01-01',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(pngWithSize(100, 100), {
          status: 206,
          headers: { 'Content-Type': 'image/png' },
        }),
      ),
    );
    const none = await adminPhotosCrop({
      request: new Request('https://www.lougehrigfanclub.com/api/admin/photos/crop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 7,
          decision: 'none_needed',
          source_width: 100,
          source_height: 100,
        }),
      }),
      env: { DB: db, PUBLIC_B2_BASE_URL: 'https://f000.backblazeb2.com/file/bucket' },
    });
    expect(none.status).toBe(200);
    expect((await none.json()).decision).toBe('none_needed');

    const cleared = await adminPhotosCrop({
      request: new Request('https://www.lougehrigfanclub.com/api/admin/photos/crop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 7, decision: null }),
      }),
      env: { DB: db, PUBLIC_B2_BASE_URL: 'https://f000.backblazeb2.com/file/bucket' },
    });
    expect(cleared.status).toBe(200);
    expect((await cleared.json()).decision).toBeNull();
    // Clear must null the stored row (not just the response).
    expect(db.prepare('SELECT id, url, crop_x').bind(7).first).toBeTypeOf('function');
    const row = await db.prepare('SELECT id, url, crop_x FROM photos WHERE id = ?').bind(7).first();
    expect(row).toMatchObject({
      crop_x: null,
      crop_y: null,
      crop_w: null,
      crop_h: null,
      crop_decision: null,
      crop_reviewed_at: null,
    });
  });
});

describe('GET /api/admin/photos/list uncropped filter (#5765 PR2)', () => {
  beforeEach(() => vi.restoreAllMocks());

  function makeDb(photos: Array<Record<string, unknown>>) {
    return {
      prepare(sql: string) {
        const bind = (...args: unknown[]) => ({
          async first() {
            if (sql.includes('COUNT(1)')) {
              if (sql.includes('crop_decision IS NULL')) {
                return {
                  n: photos.filter((p) => p.crop_decision == null && p.crop_x == null).length,
                };
              }
              return { n: photos.length };
            }
            return null;
          },
          async all() {
            if (sql.includes('sqlite_master')) {
              return { results: [{ name: 'photos' }] };
            }
            let rows = photos;
            if (sql.includes('crop_decision IS NULL')) {
              rows = photos.filter((p) => p.crop_decision == null && p.crop_x == null);
            }
            const limit = Number(args[0] ?? 60);
            const offset = Number(args[1] ?? 0);
            return { results: rows.slice(offset, offset + limit) };
          },
          async run() {
            return {};
          },
        });
        return { bind, first: bind().first, all: bind().all, run: bind().run };
      },
    };
  }

  it('returns only photos without a crop decision/box and exposes original preview', async () => {
    const response = await adminPhotosList({
      request: new Request('https://www.lougehrigfanclub.com/api/admin/photos/list?filter=uncropped'),
      env: {
        DB: makeDb([
          { id: 1, url: 'https://cdn.example.com/a.jpg', title: 'Needs', crop_decision: null, crop_x: null },
          {
            id: 3,
            url: 'https://cdn.example.com/c.jpg',
            title: 'Orphan box',
            crop_decision: null,
            crop_x: 0,
            crop_y: 10,
            crop_w: 100,
            crop_h: 90,
          },
          {
            id: 2,
            url: 'https://cdn.example.com/b.jpg',
            title: 'Done',
            crop_decision: 'none_needed',
            crop_x: null,
            crop_y: null,
            crop_w: null,
            crop_h: null,
          },
        ]),
      },
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.total).toBe(1);
    expect(body.items).toHaveLength(1);
    expect(body.items[0].id).toBe(1);
    expect(body.items[0].preview_url).toBe('/api/photo-media/1');
    expect(body.items[0].original_preview_url).toBe('/api/photo-media/1?original=1');
  });
});
