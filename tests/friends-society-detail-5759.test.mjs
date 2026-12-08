// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

// #5759: migration 0109 adds friends.detail and sets Society blurb + detail.

const TARGET = '0109_friends_detail_society_5759.sql';
const SOCIETY = 'The Lou Gehrig Society';
const APPROVED_BLURB = 'A nonprofit foundation, established in 1946';
const APPROVED_DETAIL =
  "A private 501(c)(3) foundation, established in 1946 and founded by Lou Gehrig's physician, Dr. Caldwell B. Esselstyn. It supports public health education, disease prevention, and medical research, and holds the rights to Gehrig's name, image, voice, words, and signature.";
const LEGACY_BLURB =
  'Supporting research and programs to conquer ALS and other neuromuscular diseases.';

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

describe('Society friends detail (#5759)', () => {
  it('adds detail column and sets Society blurb + detail', () => {
    const db = new DatabaseSync(':memory:');
    applyMigrations(db, migrationFiles());

    const cols = db.prepare(`PRAGMA table_info(friends)`).all();
    expect(cols.some((c) => c.name === 'detail')).toBe(true);

    const row = db
      .prepare(`SELECT name, blurb, detail, url FROM friends WHERE name = ?`)
      .get(SOCIETY);

    expect(row).toMatchObject({
      name: SOCIETY,
      blurb: APPROVED_BLURB,
      detail: APPROVED_DETAIL,
      url: 'https://www.thelougehrigsociety.org/',
    });
    expect(String(row.blurb).toLowerCase()).not.toContain('neuromuscular');
  });

  it('UPDATE is idempotent after the column exists', () => {
    const db = new DatabaseSync(':memory:');
    applyMigrations(
      db,
      migrationFiles().filter((f) => f !== TARGET),
    );

    const before = db.prepare(`SELECT blurb FROM friends WHERE name = ?`).get(SOCIETY);
    expect(before.blurb).toBe(LEGACY_BLURB);

    const sql = fs.readFileSync(path.join(process.cwd(), 'migrations', TARGET), 'utf8');
    const updateOnly = sql
      .split('\n')
      .filter((line) => !/^\s*ALTER TABLE/i.test(line))
      .join('\n');

    db.exec('ALTER TABLE friends ADD COLUMN detail TEXT;');
    db.exec(updateOnly);
    db.exec(updateOnly);

    const after = db.prepare(`SELECT blurb, detail FROM friends WHERE name = ?`).get(SOCIETY);
    expect(after.blurb).toBe(APPROVED_BLURB);
    expect(after.detail).toBe(APPROVED_DETAIL);
  });

  it('leaves conquer-ALS wording only in the historical 0077 seed', () => {
    const hits = [];
    for (const file of migrationFiles()) {
      const text = fs.readFileSync(path.join(process.cwd(), 'migrations', file), 'utf8');
      if (!/The Lou Gehrig Society/i.test(text)) continue;
      if (/conquer ALS and other neuromuscular diseases/i.test(text) && file !== '0077_seed_friend_lou_gehrig_society_4344.sql') {
        hits.push(file);
      }
    }
    const targetSql = fs.readFileSync(path.join(process.cwd(), 'migrations', TARGET), 'utf8');
    expect(targetSql.toLowerCase()).not.toContain('neuromuscular');
    expect(hits).toEqual([]);
  });

  it('friends list API selects detail', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'functions/api/friends/list.ts'),
      'utf8',
    );
    expect(source).toMatch(/SELECT id, name, kind, blurb, detail, url, photo_url FROM friends/);
  });
});
