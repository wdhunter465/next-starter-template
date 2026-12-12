import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const MIGRATION = '0116_content_owners_5818.sql';

function migrate(upTo) {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    if (upTo && f > upTo) break;
    db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return db;
}

function insertContentItem(db, candidateId) {
  db.prepare(
    `INSERT INTO content_items (
      candidate_id, input_stream, title, source_url, source_name, source_domain, source_type,
      content_type, summary, rights_status, source_trust_status, relevance_status, review_status,
      publication_status, privacy_flag, privacy_review_status, review_priority
    ) VALUES (
      ?, 'public_research', 'Item', ?, 'Example', 'example.test', 'archive',
      'article', 'summary', 'unknown', 'pending', 'pending', 'pending_review',
      'not_ready', 'none', 'not_applicable', 'normal'
    )`,
  ).run(candidateId, `https://example.test/${candidateId}`);
}

describe('0116 content_owners / agreements / link (#6045 / #5818)', () => {
  it('creates owner tables without changing legacy grant or use-decision row counts', () => {
    const before = migrate('0115_use_decision_master_5786.sql');
    const grantCount = before.prepare('SELECT COUNT(*) AS n FROM permission_grants').get().n;
    const decisionCount = before.prepare('SELECT COUNT(*) AS n FROM content_use_decision').get().n;
    const itemCount = before.prepare('SELECT COUNT(*) AS n FROM content_items').get().n;
    before.close();

    const db = migrate();
    const tables = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name),
    );
    expect(tables.has('content_owners')).toBe(true);
    expect(tables.has('content_owner_agreements')).toBe(true);
    expect(tables.has('content_item_owners')).toBe(true);
    expect(db.prepare('SELECT COUNT(*) AS n FROM permission_grants').get().n).toBe(grantCount);
    expect(db.prepare('SELECT COUNT(*) AS n FROM content_use_decision').get().n).toBe(decisionCount);
    expect(db.prepare('SELECT COUNT(*) AS n FROM content_items').get().n).toBe(itemCount);

    const cols = db.prepare('PRAGMA table_info(content_items)').all().map((r) => r.name);
    expect(cols).toContain('owner_id');
  });

  it('keeps content_items.owner_id nullable and does not rewrite existing rows', () => {
    const db = migrate();
    const sample = db.prepare('SELECT id, owner_id FROM content_items LIMIT 1').get();
    if (sample) {
      expect(sample.owner_id).toBeNull();
    }
    // Insert path: owner_id may stay null (unknown owner is not a row).
    insertContentItem(db, 'owner-link-null');
    const row = db
      .prepare("SELECT owner_id FROM content_items WHERE candidate_id = 'owner-link-null'")
      .get();
    expect(row.owner_id).toBeNull();
  });

  it('stores an owner and a current agreement with channel scope defaults', () => {
    const db = migrate();
    db.exec(
      "INSERT INTO content_owners (display_name, owner_kind, created_by) VALUES ('CMG', 'organization', 'test')",
    );
    const ownerId = db.prepare("SELECT id FROM content_owners WHERE display_name = 'CMG'").get().id;
    db.exec(
      `INSERT INTO content_owner_agreements (owner_id, status, source_issue, recorded_by)
       VALUES (${ownerId}, 'granted', '#6045', 'test')`,
    );
    const agr = db
      .prepare(
        'SELECT status, approved_use, permitted_website, permitted_social, superseded_at FROM content_owner_agreements WHERE owner_id = ?',
      )
      .get(ownerId);
    expect(agr).toEqual({
      status: 'granted',
      approved_use: 'ALL',
      permitted_website: 1,
      permitted_social: 1,
      superseded_at: null,
    });
  });

  it('requires source_issue when status is granted or denied', () => {
    const db = migrate();
    db.exec("INSERT INTO content_owners (display_name) VALUES ('Estate')");
    const ownerId = db.prepare("SELECT id FROM content_owners WHERE display_name = 'Estate'").get().id;
    expect(() =>
      db.exec(
        `INSERT INTO content_owner_agreements (owner_id, status) VALUES (${ownerId}, 'granted')`,
      ),
    ).toThrow(/CHECK|constraint/i);
    expect(() =>
      db.exec(
        `INSERT INTO content_owner_agreements (owner_id, status) VALUES (${ownerId}, 'denied')`,
      ),
    ).toThrow(/CHECK|constraint/i);
    db.exec(
      `INSERT INTO content_owner_agreements (owner_id, status) VALUES (${ownerId}, 'pending')`,
    );
  });

  it('rejects approved_use inconsistent with channel flags', () => {
    const db = migrate();
    db.exec("INSERT INTO content_owners (display_name) VALUES ('Pub')");
    const ownerId = db.prepare("SELECT id FROM content_owners WHERE display_name = 'Pub'").get().id;
    expect(() =>
      db.exec(
        `INSERT INTO content_owner_agreements (owner_id, approved_use, permitted_website, permitted_social)
         VALUES (${ownerId}, 'Website Only', 1, 1)`,
      ),
    ).toThrow(/CHECK|constraint/i);
  });

  it('keeps agreements append-only: supersede once, reject delete and other updates', () => {
    const db = migrate();
    db.exec("INSERT INTO content_owners (display_name) VALUES ('Repo')");
    const ownerId = db.prepare("SELECT id FROM content_owners WHERE display_name = 'Repo'").get().id;
    db.exec(
      `INSERT INTO content_owner_agreements (owner_id, status, source_issue)
       VALUES (${ownerId}, 'granted', '#1')`,
    );
    const id = db.prepare('SELECT id FROM content_owner_agreements WHERE owner_id = ?').get(ownerId).id;

    expect(() => db.exec(`DELETE FROM content_owner_agreements WHERE id = ${id}`)).toThrow(
      /append-only/i,
    );
    expect(() =>
      db.exec(`UPDATE content_owner_agreements SET status = 'denied' WHERE id = ${id}`),
    ).toThrow(/append-only/i);

    db.exec(
      `UPDATE content_owner_agreements
          SET superseded_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ${id}`,
    );
    expect(
      db.prepare('SELECT superseded_at IS NOT NULL AS done FROM content_owner_agreements WHERE id = ?').get(id)
        .done,
    ).toBe(1);

    expect(() =>
      db.exec(
        `UPDATE content_owner_agreements
            SET superseded_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ${id}`,
      ),
    ).toThrow(/append-only/i);

    // History: new current row after supersede.
    db.exec(
      `INSERT INTO content_owner_agreements (owner_id, status, approved_use, permitted_website, permitted_social, source_issue)
       VALUES (${ownerId}, 'granted', 'Website Only', 1, 0, '#2')`,
    );
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM content_owner_agreements WHERE owner_id = ?').get(ownerId).n,
    ).toBe(2);
    expect(
      db
        .prepare(
          'SELECT COUNT(*) AS n FROM content_owner_agreements WHERE owner_id = ? AND superseded_at IS NULL',
        )
        .get(ownerId).n,
    ).toBe(1);
  });

  it('supports Multi junction ordering without rewriting content_items rows', () => {
    const db = migrate();
    db.exec("INSERT INTO content_owners (display_name) VALUES ('A')");
    db.exec("INSERT INTO content_owners (display_name) VALUES ('B')");
    const a = db.prepare("SELECT id FROM content_owners WHERE display_name = 'A'").get().id;
    const b = db.prepare("SELECT id FROM content_owners WHERE display_name = 'B'").get().id;
    insertContentItem(db, 'multi-1');
    const itemId = db.prepare("SELECT id FROM content_items WHERE candidate_id = 'multi-1'").get().id;

    db.exec(
      `INSERT INTO content_item_owners (content_item_id, owner_id, ordinal) VALUES (${itemId}, ${a}, 0)`,
    );
    db.exec(
      `INSERT INTO content_item_owners (content_item_id, owner_id, ordinal) VALUES (${itemId}, ${b}, 1)`,
    );
    const ordered = db
      .prepare(
        'SELECT owner_id FROM content_item_owners WHERE content_item_id = ? ORDER BY ordinal',
      )
      .all(itemId)
      .map((r) => r.owner_id);
    expect(ordered).toEqual([a, b]);

    expect(() =>
      db.exec(
        `INSERT INTO content_item_owners (content_item_id, owner_id, ordinal) VALUES (${itemId}, ${a}, 2)`,
      ),
    ).toThrow(/UNIQUE|constraint/i);
    expect(() =>
      db.exec(
        `INSERT INTO content_item_owners (content_item_id, owner_id, ordinal) VALUES (${itemId}, ${b + 100}, 0)`,
      ),
    ).toThrow(/UNIQUE|constraint/i);

    // Single-owner nullable column remains independent of the junction.
    expect(db.prepare('SELECT owner_id FROM content_items WHERE id = ?').get(itemId).owner_id).toBeNull();
    db.exec(`UPDATE content_items SET owner_id = ${a} WHERE id = ${itemId}`);
    expect(db.prepare('SELECT owner_id FROM content_items WHERE id = ?').get(itemId).owner_id).toBe(a);
  });

  it(`applies ${MIGRATION} as the latest schema step after 0115`, () => {
    const db = migrate(MIGRATION);
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'content_owners'").get()
        ?.name,
    ).toBe('content_owners');
  });
});
