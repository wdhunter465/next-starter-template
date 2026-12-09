import { beforeEach, describe, expect, it, vi } from 'vitest';

import { onRequestPost as adminPhotosCrop } from '../functions/api/admin/photos/crop';
import { onRequestGet as adminPhotosList } from '../functions/api/admin/photos/list';

vi.mock('../functions/_lib/auth', () => ({
  requireAdmin: async () => null,
}));

describe('POST /api/admin/photos/crop (#5765 PR2)', () => {
  beforeEach(() => vi.restoreAllMocks());

  function makeDb(row: Record<string, unknown> | null) {
    const state = { row };
    return {
      prepare(sql: string) {
        const bind = (...args: unknown[]) => ({
          async first() {
            if (sql.includes('SELECT id, crop_x')) return state.row;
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
              if (args[0] === null && sql.includes('crop_decision = NULL')) {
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
    const db = makeDb({ id: 42, crop_x: null, crop_y: null, crop_w: null, crop_h: null, crop_decision: null });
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
      env: { DB: db },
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
      env: { DB: db },
    });
    expect(noop.status).toBe(400);
  });

  it('records none_needed and clears a crop', async () => {
    const db = makeDb({
      id: 7,
      crop_x: 0,
      crop_y: 10,
      crop_w: 100,
      crop_h: 90,
      crop_decision: 'cropped',
      crop_reviewed_at: '2026-01-01',
    });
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
      env: { DB: db },
    });
    expect(none.status).toBe(200);
    expect((await none.json()).decision).toBe('none_needed');

    const cleared = await adminPhotosCrop({
      request: new Request('https://www.lougehrigfanclub.com/api/admin/photos/crop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 7, decision: null }),
      }),
      env: { DB: db },
    });
    expect(cleared.status).toBe(200);
    expect((await cleared.json()).decision).toBeNull();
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
                return { n: photos.filter((p) => p.crop_decision == null).length };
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
              rows = photos.filter((p) => p.crop_decision == null);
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

  it('returns only photos without a crop decision and uses photo-media preview', async () => {
    const response = await adminPhotosList({
      request: new Request('https://www.lougehrigfanclub.com/api/admin/photos/list?filter=uncropped'),
      env: {
        DB: makeDb([
          { id: 1, url: 'https://cdn.example.com/a.jpg', title: 'Needs', crop_decision: null },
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
  });
});
