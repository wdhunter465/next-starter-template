import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as photoMediaGet } from '../functions/api/photo-media/[id].ts';
import { onRequestGet as photosGet } from '../functions/api/photos.ts';
import { onRequestGet as photoGet } from '../functions/api/photos/get.ts';
import { onRequestGet as photosListGet } from '../functions/api/photos/list.ts';
import { isUseDecisionLive, masterPermittedIds } from '../functions/_lib/use-decision-shadow.ts';

const STORED = 'https://s3.us-east-005.backblazeb2.com/LouGehrigFanClub/LGFC_a.jpg';
const B2_ENV = { B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com', B2_BUCKET: 'LouGehrigFanClub', B2_KEY_ID: 'k', B2_APP_KEY: 'a' };

function migrate() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  return db;
}
function d1(sqlite) {
  return {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...v) { args = v; return stmt; },
        async first() { return sqlite.prepare(sql).get(...args) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...args) }; },
        async run() { return sqlite.prepare(sql).run(...args); },
      };
      return stmt;
    },
  };
}
function insertPhoto(db, title) {
  db.prepare(`INSERT INTO photos (url, rights_hold, rights_status, title, is_memorabilia) VALUES (?, 0, 'unreviewed', ?, 0)`).run(STORED, title);
  const id = db.prepare('SELECT id FROM photos ORDER BY id DESC LIMIT 1').get().id;
  db.prepare('DELETE FROM content_use_decision WHERE photo_id = ?').run(id);
  return id;
}
function decide(db, id, written, interim) {
  db.prepare(`INSERT INTO content_use_decision (photo_id, written_permission, interim_status, approved_use, permitted_website, permitted_social) VALUES (?, ?, ?, 'ALL', 1, 1)`).run(id, written, interim);
}

afterEach(() => vi.unstubAllGlobals());

describe('USE_DECISION_LIVE cutover (#6356)', () => {
  it('reads only the exact value "on"', () => {
    expect(isUseDecisionLive({ USE_DECISION_LIVE: 'on' })).toBe(true);
    expect(isUseDecisionLive({ USE_DECISION_LIVE: ' ON ' })).toBe(true);
    for (const v of [undefined, '', 'off', 'true', '1']) expect(isUseDecisionLive({ USE_DECISION_LIVE: v })).toBe(false);
    expect(isUseDecisionLive(null)).toBe(false);
  });

  it('with the flag off every id passes and the database is not read', async () => {
    const db = { prepare() { throw new Error('must not read'); } };
    const out = await masterPermittedIds({ db, env: {}, assetKind: 'photo', ids: [1, 2], channel: 'website' });
    expect([...out]).toEqual([1, 2]);
  });

  it('with the flag on, only master-permitted photos pass; pending, denied and no-row are denied', async () => {
    const sqlite = migrate();
    const ok = insertPhoto(sqlite, 'ok');
    const denied = insertPhoto(sqlite, 'denied');
    const pending = insertPhoto(sqlite, 'pending');
    const none = insertPhoto(sqlite, 'none');
    decide(sqlite, ok, 'granted', 'granted');
    decide(sqlite, denied, 'denied', 'denied');
    decide(sqlite, pending, 'pending', 'pending');
    const out = await masterPermittedIds({ db: d1(sqlite), env: { USE_DECISION_LIVE: 'on' }, assetKind: 'photo', ids: [ok, denied, pending, none], channel: 'website' });
    expect([...out]).toEqual([ok]);
    sqlite.close();
  });

  it('fails closed when the resolver throws', async () => {
    const db = { prepare() { throw new Error('boom'); } };
    const out = await masterPermittedIds({ db, env: { USE_DECISION_LIVE: 'on' }, assetKind: 'photo', ids: [7], channel: 'website' });
    expect(out.size).toBe(0);
  });

  it('list, photos, get and media: unchanged when off; the master-denied photo disappears when on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('JPEGBYTES', { status: 200, headers: { 'Content-Type': 'image/jpeg' } })));
    const sqlite = migrate();
    const open = insertPhoto(sqlite, 'Open');
    const shut = insertPhoto(sqlite, 'Shut');
    decide(sqlite, open, 'granted', 'granted');
    decide(sqlite, shut, 'denied', 'denied');
    const base = { DB: d1(sqlite), PUBLIC_B2_BASE_URL: '', ...B2_ENV };
    const ctx = (url, flag, extra = {}) => ({ request: new Request(url), env: { ...base, ...flag }, waitUntil() {}, ...extra });
    const ids = async (res) => (await res.json()).items.map((i) => i.id);

    for (const [name, call] of [
      ['list', (f) => photosListGet(ctx('https://x.test/api/photos/list?limit=20', f))],
      ['photos', (f) => photosGet(ctx('https://x.test/api/photos?limit=20', f))],
    ]) {
      expect((await ids(await call({}))).sort(), `${name} off`).toEqual([open, shut].sort());
      expect(await ids(await call({ USE_DECISION_LIVE: 'on' })), `${name} on`).toEqual([open]);
    }
    const get = (id, f) => photoGet(ctx(`https://x.test/api/photos/get?id=${id}`, f, { params: {} }));
    expect((await get(shut, {})).status).toBe(200);
    expect((await get(shut, { USE_DECISION_LIVE: 'on' })).status).toBe(404);
    expect((await get(open, { USE_DECISION_LIVE: 'on' })).status).toBe(200);
    const media = (id, f) => photoMediaGet(ctx(`https://x.test/api/photo-media/${id}`, f, { params: { id: String(id) } }));
    expect((await media(shut, {})).status).toBe(200);
    expect((await media(shut, { USE_DECISION_LIVE: 'on' })).status).toBe(404);
    expect((await media(open, { USE_DECISION_LIVE: 'on' })).status).toBe(200);
    sqlite.close();
  });
});
