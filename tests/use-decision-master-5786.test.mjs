import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const MIGRATION = '0115_use_decision_master_5786.sql';

function migrate(upTo) {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    if (upTo && f > upTo) break;
    db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return db;
}

describe('0115 content_use_decision master (#6043 / #5786)', () => {
  it('creates the dark master and history tables without touching legacy permission tables', () => {
    const before = migrate('0114_seed_metmuseum_source_5853.sql');
    const grantCount = before.prepare('SELECT COUNT(*) AS n FROM permission_grants').get().n;
    before.close();

    const db = migrate();
    const tables = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name),
    );
    expect(tables.has('content_use_decision')).toBe(true);
    expect(tables.has('content_use_decision_history')).toBe(true);
    expect(db.prepare('SELECT COUNT(*) AS n FROM permission_grants').get().n).toBe(grantCount);
  });

  it('defaults a new row to pending/pending and ALL channels', () => {
    const db = migrate();
    db.exec('INSERT INTO content_use_decision (content_item_id) VALUES (1)');
    const row = db
      .prepare(
        'SELECT written_permission, interim_status, approved_use, permitted_website, permitted_social, identifies_minor, no_permission_needed FROM content_use_decision',
      )
      .get();
    expect(row).toEqual({
      written_permission: 'pending',
      interim_status: 'pending',
      approved_use: 'ALL',
      permitted_website: 1,
      permitted_social: 1,
      identifies_minor: 0,
      no_permission_needed: 0,
    });
  });

  it('rejects approved_use inconsistent with channel flags', () => {
    const db = migrate();
    expect(() =>
      db.exec(
        "INSERT INTO content_use_decision (content_item_id, approved_use, permitted_website, permitted_social) VALUES (2, 'Website Only', 1, 1)",
      ),
    ).toThrow(/CHECK|constraint/i);
    expect(() =>
      db.exec(
        "INSERT INTO content_use_decision (content_item_id, approved_use, permitted_website, permitted_social) VALUES (3, 'ALL', 1, 0)",
      ),
    ).toThrow(/CHECK|constraint/i);
  });

  it('rejects override-permit without start/end/admin/reason and accepts override-deny without end', () => {
    const db = migrate();
    expect(() =>
      db.exec(
        "INSERT INTO content_use_decision (content_item_id, override_kind, override_start, override_admin, override_reason) VALUES (4, 'permit', '2026-01-01', 'admin', 'reason')",
      ),
    ).toThrow(/CHECK|constraint/i);

    db.exec(
      "INSERT INTO content_use_decision (photo_id, override_kind, override_start, override_admin, override_reason) VALUES (10, 'deny', '2026-01-01', 'admin', 'do not use')",
    );
    expect(db.prepare('SELECT override_kind, override_end FROM content_use_decision WHERE photo_id = 10').get()).toEqual({
      override_kind: 'deny',
      override_end: null,
    });
  });

  it('requires exactly one of content_item_id or photo_id', () => {
    const db = migrate();
    expect(() => db.exec('INSERT INTO content_use_decision (notes) VALUES (\'neither\')')).toThrow(/CHECK|constraint/i);
    expect(() =>
      db.exec('INSERT INTO content_use_decision (content_item_id, photo_id) VALUES (5, 5)'),
    ).toThrow(/CHECK|constraint/i);
  });

  it('records insert and update history and keeps history append-only', () => {
    const db = migrate();
    db.exec('INSERT INTO content_use_decision (content_item_id) VALUES (6)');
    const id = db.prepare('SELECT id FROM content_use_decision WHERE content_item_id = 6').get().id;
    expect(db.prepare('SELECT change_kind FROM content_use_decision_history WHERE decision_id = ?').all(id)).toEqual([
      { change_kind: 'insert' },
    ]);

    db.exec(
      `UPDATE content_use_decision
          SET written_permission = 'granted',
              interim_status = 'granted',
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ${id}`,
    );
    const kinds = db
      .prepare('SELECT change_kind FROM content_use_decision_history WHERE decision_id = ? ORDER BY id')
      .all(id)
      .map((r) => r.change_kind);
    expect(kinds).toEqual(['insert', 'update']);

    expect(() => db.exec('DELETE FROM content_use_decision_history')).toThrow(/append-only/);
    expect(() =>
      db.exec('UPDATE content_use_decision_history SET changed_by = \'x\' WHERE decision_id = ' + id),
    ).toThrow(/append-only/);
  });

  it('is listed in the migration set applied by the scratch-db suite', () => {
    expect(readdirSync('migrations')).toContain(MIGRATION);
  });
});
