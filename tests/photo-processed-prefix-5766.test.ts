import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NEW_INTAKE_KEY_PREFIX,
  buildPhotoObjectKey,
  keyLooksProcessed,
  lgfcDisplayFilename,
  sanitizeSourceFilenameForKey,
} from '../functions/_lib/content-pipeline-media-key';
import { onRequestGet as adminPhotosList } from '../functions/api/admin/photos/list';

vi.mock('../functions/_lib/auth', () => ({
  requireAdmin: async () => null,
}));

describe('LGFC_ processed naming (#5766)', () => {
  it('builds LGFC_<id>_<sanitized>.ext without double prefix', () => {
    expect(buildPhotoObjectKey(88, 'IMG_5864.png', 'png')).toBe(`${NEW_INTAKE_KEY_PREFIX}88_IMG_5864.png`);
    expect(buildPhotoObjectKey(88, 'LGFC_IMG_5864.png', 'png')).toBe(`${NEW_INTAKE_KEY_PREFIX}88_IMG_5864.png`);
    expect(buildPhotoObjectKey(3, 'File:Gehrig CU!!.jpg', 'jpg')).toBe(`${NEW_INTAKE_KEY_PREFIX}3_Gehrig_CU.jpg`);
    expect(sanitizeSourceFilenameForKey('bad name!!.png')).toBe('bad_name');
  });

  it('detects processed keys/URLs and builds download names', () => {
    expect(keyLooksProcessed('club/LGFC_12_foo.jpg')).toBe(true);
    expect(keyLooksProcessed('https://f000.backblazeb2.com/file/bucket/bulk/x/abc.jpg')).toBe(false);
    expect(keyLooksProcessed('https://example.com/file/bucket/LGFC_9_bar.png')).toBe(true);
    expect(lgfcDisplayFilename(9, 'IMG_5864.png')).toBe(`${NEW_INTAKE_KEY_PREFIX}9_IMG_5864.png`);
  });

  it('migration 0111 adds processed_at / source_filename and backfills', () => {
    const sql = readFileSync('migrations/0111_photos_processed_marker_5766.sql', 'utf8');
    expect(sql).toContain('ALTER TABLE photos ADD COLUMN source_filename TEXT');
    expect(sql).toContain('ALTER TABLE photos ADD COLUMN processed_at TEXT');
    expect(sql).toContain("instr(lower(COALESCE(url, '')), 'lgfc_')");
  });
});

describe('GET /api/admin/photos/list unprocessed filter (#5766)', () => {
  beforeEach(() => vi.restoreAllMocks());

  function makeDb(photos: Array<Record<string, unknown>>) {
    return {
      prepare(sql: string) {
        const bind = (...args: unknown[]) => ({
          async first() {
            if (sql.includes('COUNT(1)')) {
              if (sql.includes('processed_at IS NULL')) {
                return { n: photos.filter((p) => p.processed_at == null).length };
              }
              if (sql.includes("rights_status IN")) {
                return {
                  n: photos.filter((p) =>
                    ['blocked', 'copyright_restricted'].includes(String(p.rights_status)),
                  ).length,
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
            if (sql.includes('processed_at IS NULL')) {
              rows = photos.filter((p) => p.processed_at == null);
            } else if (sql.includes("rights_status IN")) {
              rows = photos.filter((p) =>
                ['blocked', 'copyright_restricted'].includes(String(p.rights_status)),
              );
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

  it('returns only photos without processed_at and includes original/LGFC names', async () => {
    const response = await adminPhotosList({
      request: new Request('https://www.lougehrigfanclub.com/api/admin/photos/list?filter=unprocessed'),
      env: {
        DB: makeDb([
          {
            id: 1,
            url: 'https://cdn.example.com/bulk/old.jpg',
            title: 'Old',
            source_filename: 'IMG_5864.png',
            processed_at: null,
            rights_status: 'unreviewed',
          },
          {
            id: 2,
            url: 'https://cdn.example.com/LGFC_2_done.jpg',
            title: 'Done',
            source_filename: 'done.png',
            processed_at: '2026-12-08T00:00:00Z',
            rights_status: 'unreviewed',
          },
        ]),
      },
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.filter).toBe('unprocessed');
    expect(body.total).toBe(1);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      id: 1,
      source_filename: 'IMG_5864.png',
      display_filename: 'LGFC_1_IMG_5864.png',
      preview_url: '/api/photo-media/1',
    });
  });
});
