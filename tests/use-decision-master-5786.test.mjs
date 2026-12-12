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

function tableSql(db, name) {
  return db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)?.sql || '';
}

describe('0115 content_use_decision master (#6043 / #5786)', () => {
  it('applies cleanly after prior migrations and is idempotent', () => {
    const db = migrate('0114_seed_metmuseum_source_5853.sql');
    expect(tableSql(db, 'content_use_decision')).toBe('');
    db.exec(readFileSync(`migrations/${MIGRATION}`, 'utf8'));
    expect(tableSql(db, 'content_use_decision')).toMatch(/CREATE TABLE/i);
    expect(tableSql(db, 'content_use_decision_history')).toMatch(/CREATE TABLE/i);
    expect(() => db.exec(readFileSync(`migrations/${MIGRATION}`, 'utf8'))).not.toThrow();
  });

  it('defaults a new row to pending/pending and ALL channel flags', () => {
    const db = migrate();
    db.exec('INSERT INTO content_use_decision (content_item_id) VALUES (1)');
    const row = db.prepare('SELECT * FROM content_use_decision WHERE content_item_id = 1').get();
    expect(row).toMatchObject({
      written_permission: 'pending',
      interim_status: 'pending',
      approved_use: 'ALL',
      permitted_website: 1,
      permitted_social: 1,
      identifies_minor: 0,
      no_permission_needed: 0,
      override_kind: null,
      owner_id: null,
    });
  });

  it('rejects approved_use inconsistent with channel flags', () => {
    const db = migrate();
    expect(() =>
      db.exec(
        "INSERT INTO content_use_decision (content_item_id, approved_use, permitted_website, permitted_social) VALUES (2, 'Website Only', 1, 1)",
      ),
    ).toThrow(/CHECK/i);
    expect(() =>
      db.exec(
        "INSERT INTO content_use_decision (content_item_id, approved_use, permitted_website, permitted_social) VALUES (3, 'ALL', 1, 0)",
      ),
    ).toThrow(/CHECK/i);
    db.exec(
      "INSERT INTO content_use_decision (content_item_id, approved_use, permitted_website, permitted_social) VALUES (4, 'Website Only', 1, 0)",
    );
    db.exec(
      "INSERT INTO content_use_decision (photo_id, approved_use, permitted_website, permitted_social) VALUES (5, 'Social Only', 0, 1)",
    );
  });

  it('rejects override-permit without start/end/admin/reason; allows override-deny without end', () => {
    const db = migrate();
    expect(() =>
      db.exec(
        "INSERT INTO content_use_decision (content_item_id, override_kind, override_start, override_admin, override_reason) VALUES (10, 'permit', '2026-01-01', 'admin', 'reason')",
      ),
    ).toThrow(/CHECK/i);
    expect(() =>
      db.exec(
        "INSERT INTO content_use_decision (content_item_id, override_kind, override_start, override_end, override_admin) VALUES (11, 'permit', '2026-01-01', '2026-02-01', 'admin')",
      ),
    ).toThrow(/CHECK/i);
    db.exec(
      "INSERT INTO content_use_decision (content_item_id, override_kind, override_start, override_end, override_admin, override_reason, override_batch_id) VALUES (12, 'permit', '2026-01-01', '2026-02-01', 'admin', 'reason', 'batch-1')",
    );
    db.exec(
      "INSERT INTO content_use_decision (photo_id, override_kind, override_start, override_admin, override_reason) VALUES (13, 'deny', '2026-01-01', 'admin', 'deny reason')",
    );
    const deny = db.prepare('SELECT override_end FROM content_use_decision WHERE photo_id = 13').get();
    expect(deny.override_end).toBeNull();
  });

  it('rejects a row with both or neither of content_item_id and photo_id', () => {
    const db = migrate();
    expect(() => db.exec('INSERT INTO content_use_decision DEFAULT VALUES')).toThrow(/CHECK/i);
    expect(() =>
      db.exec('INSERT INTO content_use_decision (content_item_id, photo_id) VALUES (20, 21)'),
    ).toThrow(/CHECK/i);
    db.exec('INSERT INTO content_use_decision (content_item_id) VALUES (22)');
    db.exec('INSERT INTO content_use_decision (photo_id) VALUES (23)');
  });

  it('records history on insert and update, and keeps history append-only', () => {
    const db = migrate();
    db.exec("INSERT INTO content_use_decision (content_item_id, created_by) VALUES (30, 'cursor')");
    const id = db.prepare('SELECT id FROM content_use_decision WHERE content_item_id = 30').get().id;
    let hist = db.prepare('SELECT change_kind, before_json, after_json, changed_by FROM content_use_decision_history WHERE decision_id = ?').all(id);
    expect(hist).toHaveLength(1);
    expect(hist[0].change_kind).toBe('insert');
    expect(hist[0].before_json).toBeNull();
    expect(hist[0].changed_by).toBe('cursor');
    expect(JSON.parse(hist[0].after_json).written_permission).toBe('pending');

    db.prepare(
      "UPDATE content_use_decision SET written_permission = 'denied', interim_status = 'denied', updated_by = 'admin', no_permission_needed = 1 WHERE id = ?",
    ).run(id);

    hist = db
      .prepare(
        'SELECT change_kind, before_json, after_json, changed_by FROM content_use_decision_history WHERE decision_id = ? ORDER BY id',
      )
      .all(id);
    expect(hist).toHaveLength(2);
    expect(hist[1].change_kind).toBe('update');
    expect(hist[1].changed_by).toBe('admin');
    expect(JSON.parse(hist[1].before_json).written_permission).toBe('pending');
    expect(JSON.parse(hist[1].after_json).written_permission).toBe('denied');
    expect(JSON.parse(hist[1].after_json).no_permission_needed).toBe(1);

    expect(() => db.exec('UPDATE content_use_decision_history SET changed_by = \'x\' WHERE decision_id = ' + id)).toThrow(
      /append-only/,
    );
    expect(() => db.exec('DELETE FROM content_use_decision_history WHERE decision_id = ' + id)).toThrow(/append-only/);
    expect(() => db.exec('DELETE FROM content_use_decision WHERE id = ' + id)).toThrow(/not deleted/);
  });

  it('does not alter permission_grants, rights_evidence, or 0087 condition triggers', () => {
    const before = migrate('0114_seed_metmuseum_source_5853.sql');
    const after = migrate();
    for (const name of ['permission_grants', 'rights_evidence']) {
      expect(tableSql(after, name)).toBe(tableSql(before, name));
    }
    const triggerSql = (db, name) =>
      db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(name)?.sql || '';
    // 0087 condition triggers remain present and unchanged in text.
    const conditionTriggers = before
      .prepare(
        "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND (sql LIKE '%has_conditions%' OR name LIKE '%conditions%') ORDER BY name",
      )
      .all();
    expect(conditionTriggers.length).toBeGreaterThan(0);
    for (const t of conditionTriggers) {
      expect(triggerSql(after, t.name)).toBe(t.sql);
    }
  });
});
