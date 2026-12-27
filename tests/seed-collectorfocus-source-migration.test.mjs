import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const MIGRATION = 'migrations/0122_seed_collectorfocus_source_6371.sql';

function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE sources (
    id INTEGER PRIMARY KEY, source_domain TEXT UNIQUE, source_name TEXT, source_type TEXT,
    source_trust_status TEXT, source_citation TEXT)`);
  return db;
}

describe('seed collectorfocus.com source (#6371)', () => {
  it('adds one trusted row and is idempotent', () => {
    const db = freshDb();
    const sql = readFileSync(MIGRATION, 'utf8');
    db.exec(sql);
    db.exec(sql);
    const rows = db.prepare("SELECT * FROM sources WHERE source_domain = 'collectorfocus.com'").all();
    expect(rows).toHaveLength(1);
    expect(rows[0].source_trust_status).toBe('trusted');
    expect(rows[0].source_citation).toContain('/collection/LouGehrigFanClub');
    expect(rows[0].source_citation).toContain('not cleared');
  });
  it('touches only the sources table', () => {
    const sql = readFileSync(MIGRATION, 'utf8').replace(/^--.*$/gm, '');
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|DROP|ALTER)\b/i);
    expect(sql.match(/INSERT OR IGNORE INTO (\w+)/g)).toEqual(['INSERT OR IGNORE INTO sources']);
  });
});
