import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { masterPermittedIds, resolveMasterAnswer, resolveMasterAnswersForPhotos } from '../functions/_lib/use-decision-shadow.ts';

function migrate() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  return db;
}
function counting(sqlite) {
  const calls = { n: 0 };
  const db = {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...v) { args = v; return stmt; },
        async first() { calls.n++; return sqlite.prepare(sql).get(...args) ?? null; },
        async all() { calls.n++; return { results: sqlite.prepare(sql).all(...args) }; },
        async run() { calls.n++; return sqlite.prepare(sql).run(...args); },
      };
      return stmt;
    },
  };
  return { db, calls };
}
function photo(sqlite, written, interim, ownerId = null) {
  sqlite.prepare(`INSERT INTO photos (url, rights_hold, rights_status, title, is_memorabilia) VALUES ('https://x.test/a.jpg', 0, 'unreviewed', 'p', 0)`).run();
  const id = sqlite.prepare('SELECT id FROM photos ORDER BY id DESC LIMIT 1').get().id;
  sqlite.prepare('DELETE FROM content_use_decision WHERE photo_id = ?').run(id);
  if (written) {
    sqlite.prepare(`INSERT INTO content_use_decision (photo_id, written_permission, interim_status, approved_use, permitted_website, permitted_social, owner_id) VALUES (?, ?, ?, 'ALL', 1, 1, ?)`).run(id, written, interim, ownerId);
  }
  return id;
}
function owner(sqlite, name, statuses) {
  sqlite.prepare('INSERT INTO content_owners (display_name) VALUES (?)').run(name);
  const id = sqlite.prepare('SELECT id FROM content_owners WHERE display_name = ?').get(name).id;
  for (const status of statuses) {
    sqlite.prepare("INSERT INTO content_owner_agreements (owner_id, status, source_issue) VALUES (?, ?, '#6208')").run(id, status);
  }
  // Earlier agreements are superseded; the last one is current.
  const rows = sqlite.prepare('SELECT id FROM content_owner_agreements WHERE owner_id = ? ORDER BY id').all(id);
  for (const r of rows.slice(0, -1)) sqlite.prepare("UPDATE content_owner_agreements SET superseded_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(r.id);
  return id;
}

describe('batched master lookup for the live cutover (#6208)', () => {
  it('gives the same answer and reason as the per-photo resolver, owners included', async () => {
    const sqlite = migrate();
    const granted = owner(sqlite, 'Granted', ['granted']);
    const pendingOwner = owner(sqlite, 'Pending', ['pending']);
    const newestPending = owner(sqlite, 'Newest pending', ['granted', 'pending']);
    const ids = [
      photo(sqlite, 'granted', 'granted'),
      photo(sqlite, 'denied', 'denied'),
      photo(sqlite, 'pending', 'pending'),
      photo(sqlite, 'pending', 'granted'),
      photo(sqlite, 'granted', 'granted', granted),
      photo(sqlite, 'granted', 'granted', pendingOwner),
      photo(sqlite, 'granted', 'granted', newestPending),
      photo(sqlite, null, null), // no decision row
    ];
    const { db } = counting(sqlite);
    for (const channel of ['website', 'social']) {
      const batch = await resolveMasterAnswersForPhotos(db, ids, channel);
      for (const id of ids) expect(batch.get(id)).toEqual(await resolveMasterAnswer(db, 'photo', id, channel));
    }
    sqlite.close();
  });

  it('keeps the D1 query count flat: 100 photos need at most 4 queries (the per-photo path needed up to 200)', async () => {
    const sqlite = migrate();
    const o = owner(sqlite, 'O', ['granted']);
    const ids = [];
    for (let i = 0; i < 100; i++) ids.push(photo(sqlite, 'granted', 'granted', i % 2 ? o : null));
    const { db, calls } = counting(sqlite);
    const out = await masterPermittedIds({ db, env: { USE_DECISION_LIVE: 'on' }, assetKind: 'photo', ids, channel: 'website' });
    expect(out.size).toBe(100);
    expect(calls.n).toBeLessThanOrEqual(4);
    const small = counting(sqlite);
    await masterPermittedIds({ db: small.db, env: { USE_DECISION_LIVE: 'on' }, assetKind: 'photo', ids: ids.slice(0, 20), channel: 'website' });
    expect(small.calls.n).toBeLessThanOrEqual(2);
    sqlite.close();
  });

  it('handles more ids than one statement can bind (chunks of 90)', async () => {
    const sqlite = migrate();
    const ids = [];
    for (let i = 0; i < 288; i++) ids.push(photo(sqlite, 'pending', 'granted'));
    const { db, calls } = counting(sqlite);
    const out = await masterPermittedIds({ db, env: { USE_DECISION_LIVE: 'on' }, assetKind: 'photo', ids, channel: 'website' });
    expect(out.size).toBe(288);
    expect(calls.n).toBeLessThanOrEqual(4);
    sqlite.close();
  });

  it('fails closed when a batch query throws: nothing is permitted', async () => {
    const db = { prepare() { throw new Error('boom'); } };
    const out = await masterPermittedIds({ db, env: { USE_DECISION_LIVE: 'on' }, assetKind: 'photo', ids: [1, 2], channel: 'website' });
    expect(out.size).toBe(0);
  });
});
