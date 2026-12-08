// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

// #5751: migration 0108 corrects the LouGehrig.com Friends blurb.

const TARGET = '0108_update_friends_lougehrig_com_blurb_5751.sql';
const APPROVED =
  'A legacy website with basic Lou Gehrig player information, now associated with The Lou Gehrig Society (thelougehrigsociety.org).';
const LEGACY =
  'A dedicated archive of Lou Gehrig history, statistics, and memorabilia.';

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

describe('LouGehrig.com friends blurb (#5751)', () => {
  it('updates the LouGehrig.com blurb and drops memorabilia wording', () => {
    const db = new DatabaseSync(':memory:');
    applyMigrations(db, migrationFiles());

    const row = db
      .prepare(`SELECT name, blurb, url FROM friends WHERE name = 'LouGehrig.com'`)
      .get();

    expect(row).toMatchObject({
      name: 'LouGehrig.com',
      blurb: APPROVED,
      url: 'https://lougehrig.com/',
    });
    expect(String(row.blurb).toLowerCase()).not.toContain('memorabilia');
  });

  it('is idempotent when re-applied after the old seed text', () => {
    const db = new DatabaseSync(':memory:');
    applyMigrations(
      db,
      migrationFiles().filter((f) => f !== TARGET),
    );

    const before = db.prepare(`SELECT blurb FROM friends WHERE name = 'LouGehrig.com'`).get();
    expect(before.blurb).toBe(LEGACY);

    const sql = fs.readFileSync(path.join(process.cwd(), 'migrations', TARGET), 'utf8');
    db.exec(sql);
    db.exec(sql);

    const after = db.prepare(`SELECT blurb FROM friends WHERE name = 'LouGehrig.com'`).get();
    expect(after.blurb).toBe(APPROVED);
  });

  it('leaves no LouGehrig.com partner description containing memorabilia in migrations', () => {
    const hits = [];
    for (const file of migrationFiles()) {
      const text = fs.readFileSync(path.join(process.cwd(), 'migrations', file), 'utf8');
      if (!/LouGehrig\.com/i.test(text)) continue;
      if (/memorabilia/i.test(text) && file !== '0072_seed_friends_lougehrig_partners_2859.sql') {
        hits.push(file);
      }
    }
    // 0072 keeps historical seed text; 0108 must be the live correction and must not say memorabilia.
    const targetSql = fs.readFileSync(path.join(process.cwd(), 'migrations', TARGET), 'utf8');
    expect(targetSql.toLowerCase()).not.toContain('memorabilia');
    expect(hits).toEqual([]);
  });
});
