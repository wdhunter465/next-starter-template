// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

// #5457: migration 0107 seeds lougehrig.com into sources (0055 pattern).

const TARGET = '0107_seed_lougehrig_source_4839.sql';
const DOMAIN = 'lougehrig.com';

function migrationFiles() {
  return fs
    .readdirSync(path.join(process.cwd(), 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

function applyMigrations(db, files) {
  for (const file of files) {
    db.exec(fs.readFileSync(path.join(process.cwd(), 'migrations', file), 'utf8'));
  }
}

function freshDbThrough(includeTarget) {
  const db = new DatabaseSync(':memory:');
  const files = includeTarget
    ? migrationFiles()
    : migrationFiles().filter((f) => f !== TARGET);
  applyMigrations(db, files);
  return db;
}

describe('seed lougehrig.com source (#5457)', () => {
  it('inserts lougehrig.com as trusted operator (allowlisted, not cleared)', () => {
    const db = freshDbThrough(true);
    const row = db
      .prepare(
        `SELECT source_domain, source_name, source_type, source_trust_status, source_citation
         FROM sources WHERE source_domain = ?`,
      )
      .get(DOMAIN);

    expect(row).toMatchObject({
      source_domain: DOMAIN,
      source_name: 'CMG Worldwide',
      source_type: 'operator',
      source_trust_status: 'trusted',
    });
    expect(String(row.source_citation)).toMatch(/allowlisted/i);
  });

  it('is idempotent: applying the migration twice leaves one row', () => {
    const db = freshDbThrough(false);
    const sql = fs.readFileSync(path.join(process.cwd(), 'migrations', TARGET), 'utf8');
    db.exec(sql);
    db.exec(sql);

    const count = db
      .prepare('SELECT COUNT(*) AS n FROM sources WHERE source_domain = ?')
      .get(DOMAIN);
    expect(count.n).toBe(1);
  });

  it('does not change other source rows', () => {
    const db = freshDbThrough(false);
    const stableCols =
      'source_domain, source_name, source_type, source_trust_status, source_citation';
    const before = db.prepare(`SELECT ${stableCols} FROM sources ORDER BY source_domain`).all();

    db.exec(fs.readFileSync(path.join(process.cwd(), 'migrations', TARGET), 'utf8'));

    const others = db
      .prepare(
        `SELECT ${stableCols} FROM sources WHERE source_domain != ? ORDER BY source_domain`,
      )
      .all(DOMAIN);

    expect(others).toEqual(before);
  });

  it('contains only INSERT OR IGNORE (no UPDATE/DELETE/DROP/ALTER)', () => {
    const sql = fs
      .readFileSync(path.join(process.cwd(), 'migrations', TARGET), 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');
    expect(sql).toMatch(/INSERT OR IGNORE INTO sources/);
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|DROP|ALTER|REPLACE)\b/i);
  });
});
