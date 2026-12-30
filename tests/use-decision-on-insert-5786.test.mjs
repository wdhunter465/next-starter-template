import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const MIGRATION = '0119_use_decision_on_insert_5786.sql';
const PREVIOUS = '0118_seed_crossref_source_5853.sql';

// 0123 (#6386) deliberately changes the photos insert default, so this file's 0119 behaviour
// checks run on the schema as it stood before 0123.
const LAST_BEFORE_6386 = '0122_seed_collectorfocus_source_6371.sql';

function migrate(upTo = LAST_BEFORE_6386) {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    if (upTo && f > upTo) break;
    db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return db;
}

function insertContentItem(db, candidateId, verb = 'INSERT') {
  db.prepare(
    `${verb} INTO content_items (
      candidate_id, input_stream, title, source_url, source_name, source_domain, source_type,
      content_type, summary, rights_status, source_trust_status, relevance_status, review_status,
      publication_status, privacy_flag, privacy_review_status, review_priority
    ) VALUES (
      ?, 'public_research', 'Item', ?, 'Example', 'example.test', 'archive',
      'article', 'summary', 'unknown', 'pending', 'pending', 'pending_review',
      'not_ready', 'none', 'not_applicable', 'normal'
    )`,
  ).run(candidateId, `https://example.test/${candidateId}`);
  return db.prepare('SELECT id FROM content_items WHERE candidate_id = ?').get(candidateId).id;
}

function decisionsFor(db, column, id) {
  return db
    .prepare(
      `SELECT written_permission, interim_status, approved_use, permitted_website, permitted_social
         FROM content_use_decision WHERE ${column} = ?`,
    )
    .all(id)
    .map((r) => ({ ...r }));
}

const PENDING = {
  written_permission: 'pending',
  interim_status: 'pending',
  approved_use: 'ALL',
  permitted_website: 1,
  permitted_social: 1,
};

describe('0119 use decision on insert (#6203 / #5786)', () => {
  it('creates exactly one pending/pending decision row for a new content item', () => {
    const db = migrate();
    const id = insertContentItem(db, 'cand-1');
    expect(decisionsFor(db, 'content_item_id', id)).toEqual([PENDING]);
  });

  it('creates exactly one pending/pending decision row for a new photo', () => {
    const db = migrate();
    db.exec("INSERT INTO photos (photo_id, url) VALUES ('b2-1', 'https://example.test/1.jpg')");
    const id = db.prepare("SELECT id FROM photos WHERE photo_id = 'b2-1'").get().id;
    expect(decisionsFor(db, 'photo_id', id)).toEqual([PENDING]);
  });

  it('never adds a second row or aborts on re-insert or upsert of a content item', () => {
    const db = migrate();
    const id = insertContentItem(db, 'cand-2');
    insertContentItem(db, 'cand-2', 'INSERT OR IGNORE');
    db.exec(
      `INSERT INTO content_items (
        candidate_id, input_stream, title, source_url, source_name, source_domain, source_type,
        content_type, summary, rights_status, source_trust_status, relevance_status, review_status,
        publication_status, privacy_flag, privacy_review_status, review_priority
      ) VALUES (
        'cand-2', 'public_research', 'Renamed', 'https://example.test/cand-2', 'Example', 'example.test', 'archive',
        'article', 'summary', 'unknown', 'pending', 'pending', 'pending_review',
        'not_ready', 'none', 'not_applicable', 'normal'
      ) ON CONFLICT(candidate_id) DO UPDATE SET title = excluded.title`,
    );
    expect(decisionsFor(db, 'content_item_id', id)).toEqual([PENDING]);
  });

  it('keeps a decided row when the seed path replaces a photo with the same id', () => {
    const db = migrate();
    db.exec("INSERT INTO photos (id, photo_id, url) VALUES (50, 'b2-50', 'https://example.test/50.jpg')");
    db.exec(
      "UPDATE content_use_decision SET written_permission = 'granted', interim_status = 'granted' WHERE photo_id = 50",
    );
    const decisionId = db.prepare('SELECT id FROM content_use_decision WHERE photo_id = 50').get().id;

    db.exec("INSERT OR REPLACE INTO photos (id, photo_id, url) VALUES (50, 'b2-50', 'https://example.test/50b.jpg')");

    const rows = db.prepare('SELECT id, written_permission, interim_status FROM content_use_decision WHERE photo_id = 50').all();
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { id: decisionId, written_permission: 'granted', interim_status: 'granted' },
    ]);
    const kinds = db
      .prepare('SELECT change_kind FROM content_use_decision_history WHERE decision_id = ? ORDER BY id')
      .all(decisionId)
      .map((r) => r.change_kind);
    expect(kinds).toEqual(['insert', 'update']);
  });

  it('leaves an orphan pending row, with no clash, when a replace on photo_id assigns a new id', () => {
    const db = migrate();
    db.exec("INSERT INTO photos (id, photo_id, url) VALUES (60, 'b2-60', 'https://example.test/60.jpg')");
    expect(() =>
      db.exec("INSERT OR REPLACE INTO photos (id, photo_id, url) VALUES (61, 'b2-60', 'https://example.test/61.jpg')"),
    ).not.toThrow();

    expect(db.prepare('SELECT COUNT(*) AS n FROM photos WHERE id = 60').get().n).toBe(0);
    expect(decisionsFor(db, 'photo_id', 60)).toEqual([PENDING]);
    expect(decisionsFor(db, 'photo_id', 61)).toEqual([PENDING]);
  });

  it('does not touch existing records, table data or other schema objects', () => {
    const db = migrate(PREVIOUS);
    db.exec("INSERT INTO photos (id, photo_id, url) VALUES (70, 'b2-70', 'https://example.test/70.jpg')");
    const existingItem = insertContentItem(db, 'cand-old');
    const schemaBefore = db
      .prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name")
      .all()
      .map((r) => ({ ...r }));
    const decisionsBefore = db.prepare('SELECT COUNT(*) AS n FROM content_use_decision').get().n;

    db.exec(readFileSync(`migrations/${MIGRATION}`, 'utf8'));

    expect(db.prepare('SELECT COUNT(*) AS n FROM content_use_decision').get().n).toBe(decisionsBefore);
    expect(decisionsFor(db, 'photo_id', 70)).toEqual([]);
    expect(decisionsFor(db, 'content_item_id', existingItem)).toEqual([]);

    const schemaAfter = db
      .prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name")
      .all()
      .map((r) => ({ ...r }));
    const added = schemaAfter.filter((a) => !schemaBefore.some((b) => b.name === a.name && b.sql === a.sql));
    expect(added.map((r) => r.name).sort()).toEqual([
      'trg_content_items_use_decision_on_insert',
      'trg_photos_use_decision_on_insert',
    ]);
    expect(schemaBefore.every((b) => schemaAfter.some((a) => a.name === b.name && a.sql === b.sql))).toBe(true);
  });

  it('applies cleanly to a fresh database and again without error', () => {
    const db = migrate();
    expect(() => db.exec(readFileSync(`migrations/${MIGRATION}`, 'utf8'))).not.toThrow();
    expect(readdirSync('migrations')).toContain(MIGRATION);
  });
});
