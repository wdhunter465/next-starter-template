// @vitest-environment node
// #5651: the photo removal tool. Real SQLite in memory stands in for D1; the B2 delete is a spy.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  b2KeyFromUrl,
  parseArgs,
  parsePhotos,
  phashFromTags,
  renderReport,
  runRemoval,
} from '../scripts/ops/remove-photos-lib.mjs';

/** Wraps node:sqlite in the D1 shape the tool uses: prepare().bind().first()/all()/run(). */
function d1(sqlite) {
  return {
    prepare(sql) {
      const make = (args) => ({
        bind: (...a) => make(a),
        first: async () => sqlite.prepare(sql).get(...args) ?? null,
        all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
        run: async () => sqlite.prepare(sql).run(...args),
      });
      return make([]);
    },
  };
}

const URL_OF = (key) => `https://s3.us-east-005.backblazeb2.com/LouGehrigFanClub/bulk/bulk-20261125-1642/${key}.jpg`;
const FOUR = [
  { id: 9691, phash: '2aec4a52da66b255', key: '9eecfefef02900cd' },
  { id: 9689, phash: '26ae9ebe3e260100', key: '6e2ee1e1b20367a1' },
  { id: 9684, phash: '3222222a22323222', key: '2ba4425b13668a77' },
  { id: 9683, phash: '3a2a32323a2a323a', key: '1f505006b63ac091' },
];

let sqlite;
let db;
let deleted;
const deleteObject = async (key) => {
  deleted.push(key);
  return { versionsDeleted: 1 };
};
const entries = FOUR.map(({ id, phash }) => ({ id, phash }));

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE photos (id INTEGER PRIMARY KEY, photo_id TEXT, url TEXT, title TEXT, tags TEXT, created_at TEXT, is_memorabilia INTEGER);
    CREATE TABLE milestones (id INTEGER PRIMARY KEY, photo_id INTEGER);
    CREATE TABLE weekly_matchups (id INTEGER PRIMARY KEY, photo_a_id INTEGER, photo_b_id INTEGER);
    CREATE TABLE content_inventory_media (id INTEGER PRIMARY KEY, media_id INTEGER);
    CREATE TABLE matchup_entries (id INTEGER PRIMARY KEY, photo_id INTEGER);
    CREATE TABLE join_requests (id INTEGER PRIMARY KEY, profile_photo_id INTEGER);
    CREATE TABLE matchup_tournaments (id INTEGER PRIMARY KEY, champion_photo_ids TEXT);
    CREATE TABLE media_assets (id INTEGER PRIMARY KEY, b2_key TEXT);
  `);
  for (const p of FOUR) {
    sqlite
      .prepare('INSERT INTO photos (id, photo_id, url, title, tags, created_at, is_memorabilia) VALUES (?,?,?,?,?,?,0)')
      .run(p.id, `${p.key}ffff`, URL_OF(p.key), null, `bulk_batch:bulk-20261125-1642,phash:${p.phash},screenshot:ok`, '2026-11-25 16:47:51');
  }
  // An unrelated photo that must never be touched.
  sqlite.prepare('INSERT INTO photos (id, photo_id, url, tags) VALUES (855, ?, ?, ?)').run('keep', URL_OF('keepkeepkeepkeep'), 'phash:0000000000000000');
  db = d1(sqlite);
  deleted = [];
});

const ids = () => sqlite.prepare('SELECT id FROM photos ORDER BY id').all().map((r) => r.id);

describe('argument parsing and helpers (#5651)', () => {
  it('parses id:phash pairs', () => {
    expect(parsePhotos('9691:2aec4a52da66b255, 9689:26AE9EBE3E260100')).toEqual([
      { id: 9691, phash: '2aec4a52da66b255' },
      { id: 9689, phash: '26ae9ebe3e260100' },
    ]);
  });
  it('rejects a missing or malformed hash, a bad id, a duplicate and an empty list', () => {
    expect(() => parsePhotos('9691')).toThrow();
    expect(() => parsePhotos('9691:abc')).toThrow();
    expect(() => parsePhotos('x:2aec4a52da66b255')).toThrow();
    expect(() => parsePhotos('9691:2aec4a52da66b255,9691:2aec4a52da66b255')).toThrow();
    expect(() => parsePhotos('')).toThrow();
  });
  it('parses id:file=name proofs for rows that have no phash tag (#6115)', () => {
    expect(parsePhotos('9547:file=LGFC_1234_Name.jpg,9544:2aec4a52da66b255')).toEqual([
      { id: 9547, file: 'LGFC_1234_Name.jpg' },
      { id: 9544, phash: '2aec4a52da66b255' },
    ]);
    expect(() => parsePhotos('9547:file=')).toThrow();
    expect(() => parsePhotos('9547:file=../x.jpg')).toThrow();
    expect(() => parsePhotos('9547:file=a:b.jpg')).toThrow();
  });
  it('parses --keep-media-assets and defaults it off (#6115)', () => {
    expect(parseArgs(['--photos', '9691:2aec4a52da66b255']).keepMediaAssets).toBe(false);
    expect(parseArgs(['--photos', '9691:2aec4a52da66b255', '--keep-media-assets']).keepMediaAssets).toBe(true);
  });
  it('reads the phash tag and the B2 key', () => {
    expect(phashFromTags('a:b,phash:2AEC4A52DA66B255,c')).toBe('2aec4a52da66b255');
    expect(phashFromTags('a:b')).toBeNull();
    expect(b2KeyFromUrl(URL_OF('9eecfefef02900cd'))).toBe('bulk/bulk-20261125-1642/9eecfefef02900cd.jpg');
    expect(b2KeyFromUrl('not a url')).toBeNull();
  });
});

describe('removal (#5651)', () => {
  it('dry run reports all four as removable and deletes nothing', async () => {
    const report = await runRemoval(db, entries, { deleteObject, apply: false });
    expect(report.plans.map((p) => p.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(report.removed).toEqual([]);
    expect(deleted).toEqual([]);
    expect(ids()).toEqual([855, 9683, 9684, 9689, 9691]);
  });

  it('apply removes exactly the four B2 objects and the four rows, and keeps the before-state', async () => {
    const report = await runRemoval(db, entries, { deleteObject, apply: true });
    expect(report.failed).toEqual([]);
    expect(report.removed.length).toBe(4);
    expect(deleted.sort()).toEqual(FOUR.map((p) => `bulk/bulk-20261125-1642/${p.key}.jpg`).sort());
    expect(ids()).toEqual([855]);
    expect(report.removed[0].before.url).toContain('backblazeb2.com');
  });

  it('refuses a hash mismatch and deletes nothing at all, even for the photos that match', async () => {
    const wrong = [...entries];
    wrong[1] = { id: 9689, phash: 'ffffffffffffffff' };
    const report = await runRemoval(db, wrong, { deleteObject, apply: true });
    expect(report.plans.map((p) => p.status)).toEqual(['ok', 'phash_mismatch', 'ok', 'ok']);
    expect(report.removed).toEqual([]);
    expect(deleted).toEqual([]);
    expect(ids().length).toBe(5);
    expect(renderReport(report)).toMatch(/photo 9689: REFUSED \(phash_mismatch\) expected ffffffffffffffff, stored phash [0-9a-f]{16}/);
  });

  it('removes a row that has no phash when the exact file name is given, and refuses a wrong name (#6115)', async () => {
    sqlite.prepare('INSERT INTO photos (id, photo_id, url, tags) VALUES (9547, ?, ?, ?)').run('lgfc', 'https://s3.us-east-005.backblazeb2.com/LouGehrigFanClub/discovery/LGFC_1234_Name.jpg', 'source:wikimedia');
    const wrong = await runRemoval(db, [{ id: 9547, file: 'LGFC_9999_Other.jpg' }], { deleteObject, apply: true });
    expect(wrong.plans[0].status).toBe('file_mismatch');
    expect(renderReport(wrong)).toContain('expected file LGFC_9999_Other.jpg, stored file LGFC_1234_Name.jpg');
    expect(deleted).toEqual([]);
    const right = await runRemoval(db, [{ id: 9547, file: 'LGFC_1234_Name.jpg' }], { deleteObject, apply: true });
    expect(right.failed).toEqual([]);
    expect(deleted).toEqual(['discovery/LGFC_1234_Name.jpg']);
    expect(ids()).not.toContain(9547);
  });

  it('a media_assets record blocks removal unless keepMediaAssets is set, and the record is kept (#6115)', async () => {
    sqlite.prepare('INSERT INTO media_assets (id, b2_key) VALUES (1, ?)').run('bulk/bulk-20261125-1642/9eecfefef02900cd.jpg');
    const one = [{ id: 9691, phash: '2aec4a52da66b255' }];
    const blocked = await runRemoval(db, one, { deleteObject, apply: true });
    expect(blocked.plans[0].status).toBe('referenced');
    expect(deleted).toEqual([]);
    const done = await runRemoval(db, one, { deleteObject, apply: true, keepMediaAssets: true });
    expect(done.failed).toEqual([]);
    expect(deleted).toEqual(['bulk/bulk-20261125-1642/9eecfefef02900cd.jpg']);
    expect(ids()).not.toContain(9691);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM media_assets').get().n).toBe(1);
  });

  it('keepMediaAssets still refuses a photo that a matchup or milestone uses (#6115)', async () => {
    sqlite.prepare('INSERT INTO milestones (id, photo_id) VALUES (1, 9691)').run();
    const report = await runRemoval(db, [{ id: 9691, phash: '2aec4a52da66b255' }], { deleteObject, apply: true, keepMediaAssets: true });
    expect(report.plans[0].status).toBe('referenced');
    expect(deleted).toEqual([]);
  });

  it('refuses an id that does not exist', async () => {
    const report = await runRemoval(db, [{ id: 1, phash: '2aec4a52da66b255' }], { deleteObject, apply: true });
    expect(report.plans[0].status).toBe('not_found');
    expect(deleted).toEqual([]);
  });

  it('refuses a photo that is still referenced, and deletes nothing', async () => {
    sqlite.prepare('INSERT INTO milestones (photo_id) VALUES (9684)').run();
    const report = await runRemoval(db, entries, { deleteObject, apply: true });
    const bad = report.plans.find((p) => p.id === 9684);
    expect(bad.status).toBe('referenced');
    expect(bad.refs).toEqual({ milestones: 1 });
    expect(deleted).toEqual([]);
    expect(ids().length).toBe(5);
  });

  it('treats a media record or a tournament list that names the photo as a reference', async () => {
    sqlite.prepare('INSERT INTO media_assets (b2_key) VALUES (?)').run('bulk/bulk-20261125-1642/9eecfefef02900cd.jpg');
    sqlite.prepare("INSERT INTO matchup_tournaments (champion_photo_ids) VALUES ('[9683]')").run();
    const report = await runRemoval(db, entries, { deleteObject, apply: true });
    const byId = Object.fromEntries(report.plans.map((p) => [p.id, p.status]));
    expect(byId[9691]).toBe('referenced');
    expect(byId[9683]).toBe('referenced');
    expect(deleted).toEqual([]);
  });

  it('a failed B2 delete leaves the row, so a re-run can finish', async () => {
    const failing = async () => {
      throw new Error('B2 down');
    };
    const report = await runRemoval(db, entries, { deleteObject: failing, apply: true });
    expect(report.removed).toEqual([]);
    expect(report.failed.length).toBe(4);
    expect(ids().length).toBe(5);
  });
});

describe('the removal workflow cannot delete by accident (#5651)', () => {
  const workflow = readFileSync('.github/workflows/ops-remove-photos.yml', 'utf8');
  const steps = workflow.split(/\n      - name: /).slice(1);
  const dry = steps.find((block) => block.startsWith('Check the photos (dry run)'));
  const apply = steps.find((block) => block.startsWith('Remove the photos (apply)'));

  it('is manual only and defaults to a dry run', () => {
    expect(workflow.includes('workflow_dispatch:')).toBe(true);
    expect(workflow.includes('\n  schedule:')).toBe(false);
    expect(/apply:[\s\S]*?default: "false"/.test(workflow)).toBe(true);
  });

  it('runs only for the repository owner, requires an open Issue, confirm and main to apply', () => {
    expect(workflow.includes("github.actor == 'wdhunter465'")).toBe(true);
    expect(workflow.includes('is not open; refusing')).toBe(true);
    expect(workflow.includes('apply needs confirm=confirm')).toBe(true);
    expect(workflow.includes('refs/heads/main')).toBe(true);
  });

  it('only the apply step holds the B2 secrets; the dry run holds none', () => {
    expect(apply.includes('secrets.B2_APP_KEY')).toBe(true);
    expect(apply.includes('--apply')).toBe(true);
    expect(dry.includes('B2_')).toBe(false);
    expect(dry.includes('--apply')).toBe(false);
  });

  it('passes inputs through env and never expands them inside a run script', () => {
    for (const block of [dry, apply]) {
      const run = block.slice(block.indexOf('run:'));
      expect(run.includes('${{')).toBe(false);
    }
  });

  it('asks for read-only permissions', () => {
    expect(/permissions:\n  contents: read\n  issues: read\n/.test(workflow)).toBe(true);
    expect(workflow.includes('contents: write')).toBe(false);
  });
});
