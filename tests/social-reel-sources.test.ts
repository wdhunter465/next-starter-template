// @vitest-environment node
// #5605: reel-sources is bridge-token only and returns keys/alt texts for an approved reel due soon.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { onRequestGet as sourcesGet } from '../functions/api/social/reel-sources/[id]';
import {
  isReelRenderable,
  setReelQueueForTests,
  type SocialReel,
} from '../functions/_lib/social-reel-queue';

const TOKEN = 'bridge-token';
const REEL_ID = '2026-12-10-reel';
const PHOTO_IDS = [901, 902, 903, 904, 905, 906, 907, 908, 909, 910];

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  const dir = path.join(process.cwd(), 'migrations');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
  }
  const prepare = (sql: string) => {
    const stmt = sqlite.prepare(sql);
    const bound = (...args: SQLInputValue[]) => ({
      async first() {
        return stmt.get(...args) ?? null;
      },
      async all() {
        return { results: stmt.all(...args) };
      },
      async run() {
        stmt.run(...args);
        return { success: true };
      },
    });
    return { bind: bound };
  };
  return { sqlite, db: { prepare } };
}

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

function seedPhotos(sqlite: DatabaseSync) {
  for (const id of PHOTO_IDS) {
    sqlite
      .prepare(
        "INSERT INTO photos (id, url, rights_hold, publication_eligible) VALUES (?, ?, 0, 1)",
      )
      .run(id, `https://s3.us-east-005.backblazeb2.com/LouGehrigFanClub/photos/${id}.jpg`);
  }
}

describe('social reel-sources route (#5605)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setReelQueueForTests({ reels: [fixtureReel()] });
  });
  afterEach(() => {
    vi.useRealTimers();
    setReelQueueForTests(null);
  });

  const call = (db: unknown, id: string, token: string | null = TOKEN) =>
    sourcesGet({
      request: new Request(`https://example.test/api/social/reel-sources/${id}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }),
      env: { DB: db, SCHEDULED_CONTENT_BRIDGE_TOKEN: TOKEN },
      params: { id },
    });

  it('rejects a call without the bridge token', async () => {
    const { db } = makeDb();
    vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));
    expect((await call(db, REEL_ID, null)).status).toBe(401);
  });

  it('is renderable from 48 hours before publish through 4 hours after', () => {
    const reel = fixtureReel();
    expect(isReelRenderable(reel, Date.parse('2026-12-08T10:00:00Z'))).toBe(false);
    expect(isReelRenderable(reel, Date.parse('2026-12-09T12:00:00Z'))).toBe(true);
    // 10:20 ET is 20 minutes after the 10:00 ET publish time (15:00Z).
    expect(isReelRenderable(reel, Date.parse('2026-12-10T15:20:00Z'))).toBe(true);
    expect(isReelRenderable(reel, Date.parse('2026-12-10T19:01:00Z'))).toBe(false);
  });

  it('returns the 10 keys and alt texts for a valid reel', async () => {
    const { sqlite, db } = makeDb();
    seedPhotos(sqlite);
    vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));

    const res = await call(db, REEL_ID);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.reel_id).toBe(REEL_ID);
    expect(body.photos).toHaveLength(10);
    expect(body.photos[0]).toEqual({
      photo_id: 901,
      key: 'photos/901.jpg',
      alt_text: 'alt 901',
    });
    expect(JSON.stringify(body)).not.toMatch(/X-Amz-Signature|Authorization|secret|app.?key/i);
  });

  it('returns 409 naming the photo if any is blocked or uncleared', async () => {
    const { sqlite, db } = makeDb();
    seedPhotos(sqlite);
    sqlite.prepare("UPDATE photos SET rights_status = 'blocked' WHERE id = 905").run();
    vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));

    const res = await call(db, REEL_ID);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, photo_id: 905 });
  });

  it('still serves sources 20 minutes after publish and 404s after 4 hours', async () => {
    const { sqlite, db } = makeDb();
    seedPhotos(sqlite);
    vi.setSystemTime(new Date('2026-12-10T15:20:00Z'));
    expect((await call(db, REEL_ID)).status).toBe(200);
    vi.setSystemTime(new Date('2026-12-10T19:01:00Z'));
    expect((await call(db, REEL_ID)).status).toBe(404);
  });

  it('returns 404 for a reel outside the 48-hour window or unknown', async () => {
    const { sqlite, db } = makeDb();
    seedPhotos(sqlite);
    vi.setSystemTime(new Date('2026-12-08T10:00:00Z'));
    expect((await call(db, REEL_ID)).status).toBe(404);
    vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));
    expect((await call(db, 'not-a-reel')).status).toBe(404);
  });
});
