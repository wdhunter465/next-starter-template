import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as photoMediaGet } from '../functions/api/photo-media/[id].ts';
import { onRequestGet as photosGet } from '../functions/api/photos.ts';
import { onRequestGet as photoGet } from '../functions/api/photos/get.ts';
import { onRequestGet as photosListGet } from '../functions/api/photos/list.ts';

const ON = { USE_DECISION_SHADOW: 'on' };
const OFF = { USE_DECISION_SHADOW: 'off' };
const STORED = 'https://s3.us-east-005.backblazeb2.com/LouGehrigFanClub/LGFC_a.jpg';
const B2_ENV = {
  B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
  B2_BUCKET: 'LouGehrigFanClub',
  B2_KEY_ID: 'keyid',
  B2_APP_KEY: 'appkey',
};

function migrate() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return db;
}

function d1(sqlite) {
  return {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...values) {
          args = values;
          return stmt;
        },
        async first() {
          return sqlite.prepare(sql).get(...args) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...args) };
        },
        async run() {
          return sqlite.prepare(sql).run(...args);
        },
      };
      return stmt;
    },
  };
}

function insertPhoto(db, extra = {}) {
  db.prepare(
    `INSERT INTO photos (url, rights_hold, rights_hold_reason, reviewed_by, rights_status, title, is_memorabilia)
     VALUES (?, 0, NULL, NULL, ?, ?, 0)`,
  ).run(extra.url ?? STORED, extra.rights_status ?? 'unreviewed', extra.title ?? 'Photo');
  const id = db.prepare('SELECT id FROM photos ORDER BY id DESC LIMIT 1').get().id;
  db.prepare('DELETE FROM content_use_decision WHERE photo_id = ?').run(id);
  return id;
}

function setPhotoDecision(db, photoId, written, interim) {
  db.prepare(
    `INSERT INTO content_use_decision (photo_id, written_permission, interim_status, approved_use, permitted_website, permitted_social)
     VALUES (?, ?, ?, 'ALL', 1, 1)`,
  ).run(photoId, written, interim);
}

function logRows(db) {
  return db
    .prepare(
      'SELECT surface, asset_kind, asset_id, channel, legacy_answer, master_answer, hit_count FROM use_decision_shadow_log ORDER BY id',
    )
    .all();
}

function collectWaitUntil() {
  const pending = [];
  return {
    waitUntil(promise) {
      pending.push(Promise.resolve(promise));
    },
    async flush() {
      await Promise.all(pending);
    },
  };
}

async function readBody(response) {
  return {
    status: response.status,
    headers: [...response.headers.entries()],
    body: await response.text(),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('photo surface shadow (#6207 / #5786)', () => {
  it('keeps list, get, and media responses byte-identical with shadow on and off', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('JPEGBYTES', { status: 200, headers: { 'Content-Type': 'image/jpeg' } })),
    );
    const db = migrate();
    const permitted = insertPhoto(db, { rights_status: 'unreviewed', title: 'Open' });
    insertPhoto(db, { rights_status: 'blocked', title: 'Held' });
    setPhotoDecision(db, permitted, 'granted', 'granted');

    const envBase = { DB: d1(db), PUBLIC_B2_BASE_URL: '', ...B2_ENV };

    async function runAll(flag) {
      const pending = collectWaitUntil();
      const context = (url, extra = {}) => ({
        request: new Request(url),
        env: { ...envBase, ...flag },
        waitUntil: pending.waitUntil,
        ...extra,
      });
      const list = await readBody(await photosListGet(context('https://example.test/api/photos/list?limit=20')));
      const photos = await readBody(await photosGet(context('https://example.test/api/photos?limit=20')));
      const get = await readBody(
        await photoGet(context(`https://example.test/api/photos/get?id=${permitted}`, { params: {} })),
      );
      const media = await readBody(
        await photoMediaGet(
          context(`https://example.test/api/photo-media/${permitted}`, { params: { id: String(permitted) } }),
        ),
      );
      await pending.flush();
      return { list, photos, get, media };
    }

    const off = await runAll(OFF);
    db.prepare('DELETE FROM use_decision_shadow_log').run();
    const on = await runAll(ON);
    expect(on).toEqual(off);
    db.close();
  });

  it('logs one row when legacy permits a photo and the master denies it', async () => {
    const db = migrate();
    const photoId = insertPhoto(db, { rights_status: 'unreviewed' });
    setPhotoDecision(db, photoId, 'denied', 'denied');
    const pending = collectWaitUntil();
    const response = await photoGet({
      request: new Request(`https://example.test/api/photos/get?id=${photoId}`),
      params: {},
      env: { DB: d1(db), ...ON },
      waitUntil: pending.waitUntil,
    });
    expect(response.status).toBe(200);
    await pending.flush();
    expect(logRows(db)).toEqual([
      {
        surface: 'photos/get',
        asset_kind: 'photo',
        asset_id: photoId,
        channel: 'website',
        legacy_answer: 'permit',
        master_answer: 'deny',
        hit_count: 1,
      },
    ]);
    db.close();
  });

  it('samples held-back list ids so a legacy deny / master permit is logged', async () => {
    const db = migrate();
    const held = insertPhoto(db, { rights_status: 'blocked' });
    setPhotoDecision(db, held, 'granted', 'granted');
    const pending = collectWaitUntil();
    const response = await photosListGet({
      request: new Request('https://example.test/api/photos/list?limit=20'),
      env: { DB: d1(db), ...ON },
      waitUntil: pending.waitUntil,
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.items.map((item) => item.id)).not.toContain(held);
    await pending.flush();
    expect(logRows(db)).toEqual([
      {
        surface: 'photos/list',
        asset_kind: 'photo',
        asset_id: held,
        channel: 'website',
        legacy_answer: 'deny',
        master_answer: 'permit',
        hit_count: 1,
      },
    ]);
    db.close();
  });

  it('does not change or delay the response when shadowCompare fails', async () => {
    const db = migrate();
    const photoId = insertPhoto(db, { rights_status: 'unreviewed' });
    setPhotoDecision(db, photoId, 'denied', 'denied');
    const pending = collectWaitUntil();
    const started = Date.now();
    const response = await photosGet({
      request: new Request('https://example.test/api/photos?limit=20'),
      env: {
        DB: {
          prepare(sql) {
            if (String(sql).includes('content_use_decision') || String(sql).includes('use_decision_shadow_log')) {
              throw new Error('shadow db down');
            }
            return d1(db).prepare(sql);
          },
        },
        ...ON,
      },
      waitUntil: pending.waitUntil,
    });
    const elapsed = Date.now() - started;
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.items.map((item) => item.id)).toContain(photoId);
    expect(elapsed).toBeLessThan(1000);
    await pending.flush();
    expect(logRows(db)).toEqual([]);
    db.close();
  });

  it('makes zero extra prepare calls from the four handlers when the flag is off', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('JPEGBYTES', { status: 200, headers: { 'Content-Type': 'image/jpeg' } })),
    );
    const db = migrate();
    const permitted = insertPhoto(db, { rights_status: 'unreviewed' });
    const held = insertPhoto(db, { rights_status: 'blocked' });
    setPhotoDecision(db, permitted, 'granted', 'granted');
    setPhotoDecision(db, held, 'granted', 'granted');

    function countingDb() {
      const inner = d1(db);
      const prepares = [];
      return {
        prepares,
        db: {
          prepare(sql) {
            prepares.push(String(sql));
            return inner.prepare(sql);
          },
        },
      };
    }

    async function runOff(handler, context) {
      const counted = countingDb();
      const pending = collectWaitUntil();
      const response = await handler({
        ...context,
        env: { DB: counted.db, PUBLIC_B2_BASE_URL: '', ...B2_ENV, ...OFF },
        waitUntil: pending.waitUntil,
      });
      const preparesAfterResponse = counted.prepares.length;
      await pending.flush();
      return { response, prepares: counted.prepares, preparesAfterResponse };
    }

    const list = await runOff(photosListGet, {
      request: new Request('https://example.test/api/photos/list?limit=20'),
    });
    const photos = await runOff(photosGet, {
      request: new Request('https://example.test/api/photos?limit=20'),
    });
    const getOk = await runOff(photoGet, {
      request: new Request(`https://example.test/api/photos/get?id=${permitted}`),
      params: {},
    });
    const getMissing = await runOff(photoGet, {
      request: new Request(`https://example.test/api/photos/get?id=${held}`),
      params: {},
    });
    const mediaOk = await runOff(photoMediaGet, {
      request: new Request(`https://example.test/api/photo-media/${permitted}`),
      params: { id: String(permitted) },
    });
    const mediaMissing = await runOff(photoMediaGet, {
      request: new Request(`https://example.test/api/photo-media/${held}`),
      params: { id: String(held) },
    });

    expect(list.response.status).toBe(200);
    expect(photos.response.status).toBe(200);
    expect(getOk.response.status).toBe(200);
    expect(getMissing.response.status).toBe(404);
    expect(mediaOk.response.status).toBe(200);
    expect(mediaMissing.response.status).toBe(404);

    for (const result of [list, photos, getOk, getMissing, mediaOk, mediaMissing]) {
      expect(result.prepares.length).toBe(result.preparesAfterResponse);
      expect(
        result.prepares.some((sql) =>
          sql.includes("COALESCE(rights_status, 'unreviewed') IN ('blocked', 'copyright_restricted')"),
        ),
      ).toBe(false);
      expect(result.prepares.some((sql) => sql.includes('SELECT id, rights_status FROM photos WHERE id = ?'))).toBe(
        false,
      );
      expect(result.prepares.some((sql) => sql.includes('content_use_decision'))).toBe(false);
      expect(result.prepares.some((sql) => sql.includes('use_decision_shadow_log'))).toBe(false);
    }

    db.close();
  });
});
