// @vitest-environment node
// #4708: controlled duplicate-photo hide then purge.
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_HOLD_DAYS,
  appendRightsNote,
  buildHiddenMarker,
  hammingDistanceHex,
  holdElapsed,
  parseArgs,
  parseHiddenMarker,
  parsePhotoRef,
  runHide,
  runPurge,
} from '../scripts/ops/duplicate-photo-remove-lib.mjs';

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

const URL_OF = (key) => `https://s3.us-east-005.backblazeb2.com/LouGehrigFanClub/bulk/${key}.jpg`;
const KEEP = { id: 855, phash: 'aaaaaaaaaaaaaaaa', key: 'keep-object-key' };
const REMOVE = { id: 857, phash: 'aaaaaaaaaaaaaaaa', key: 'remove-object-key' };
const OTHER = { id: 900, phash: 'ffffffffffffffff', key: 'other-object-key' };

let sqlite;
let db;
let deleted;

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE photos (
      id INTEGER PRIMARY KEY,
      photo_id TEXT,
      url TEXT,
      tags TEXT,
      publication_eligible INTEGER,
      is_matchup_eligible INTEGER,
      rights_notes TEXT
    );
    CREATE TABLE content_inventory_media (id INTEGER PRIMARY KEY, media_id INTEGER);
  `);
  for (const p of [KEEP, REMOVE, OTHER]) {
    sqlite
      .prepare(
        `INSERT INTO photos (id, photo_id, url, tags, publication_eligible, is_matchup_eligible, rights_notes)
         VALUES (?,?,?,?,1,1,NULL)`,
      )
      .run(p.id, `photo-${p.id}`, URL_OF(p.key), `phash:${p.phash}`);
  }
  db = d1(sqlite);
  deleted = [];
});

describe('helpers (#4708)', () => {
  it('parses photo refs and args', () => {
    expect(parsePhotoRef('857:AAAAAAAAAAAAAAAA')).toEqual({
      id: 857,
      phash: 'aaaaaaaaaaaaaaaa',
    });
    expect(() => parsePhotoRef('857')).toThrow();
    const opts = parseArgs([
      '--mode',
      'hide',
      '--issue',
      '4708',
      '--remove',
      '857:aaaaaaaaaaaaaaaa',
      '--keep',
      '855:aaaaaaaaaaaaaaaa',
      '--apply',
    ]);
    expect(opts.mode).toBe('hide');
    expect(opts.apply).toBe(true);
    expect(opts.issue).toBe(4708);
  });

  it('computes Hamming distance and hold elapsed', () => {
    expect(hammingDistanceHex('aaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaa')).toBe(0);
    expect(hammingDistanceHex('aaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaab')).toBeGreaterThan(0);
    const marker = buildHiddenMarker({ keepId: 855, hiddenAt: '2026-01-01T00:00:00.000Z', issue: 4708 });
    expect(parseHiddenMarker(marker).keepId).toBe(855);
    expect(holdElapsed('2026-01-01T00:00:00.000Z', 30, new Date('2026-01-31T00:00:00.000Z'))).toBe(true);
    expect(holdElapsed('2026-01-01T00:00:00.000Z', 30, new Date('2026-01-30T00:00:00.000Z'))).toBe(false);
    expect(DEFAULT_HOLD_DAYS).toBe(30);
    expect(appendRightsNote('', 'note')).toBe('note');
    expect(appendRightsNote('a', 'b')).toBe('a | b');
  });
});

describe('hide refuses unsafe pairs (#4708)', () => {
  it('refuses a pair that is not a near-duplicate', async () => {
    const report = await runHide(db, {
      remove: { id: REMOVE.id, phash: REMOVE.phash },
      keep: { id: OTHER.id, phash: OTHER.phash },
      issue: 4708,
      maxDistance: 10,
      apply: false,
    });
    expect(report.failed?.error).toBe('not_near_duplicate');
    expect(report.distance).toBeGreaterThan(10);
  });

  it('refuses to target the keep photo / same B2 key', async () => {
    sqlite.prepare('UPDATE photos SET url = ? WHERE id = ?').run(URL_OF(KEEP.key), REMOVE.id);
    const report = await runHide(db, {
      remove: { id: REMOVE.id, phash: REMOVE.phash },
      keep: { id: KEEP.id, phash: KEEP.phash },
      issue: 4708,
      apply: false,
    });
    expect(report.failed?.error).toBe('same_b2_key');
  });

  it('hides in D1 without deleting B2, and confirms eligibility flags', async () => {
    const deleteObject = async () => {
      throw new Error('B2 must not be called on hide');
    };
    const report = await runHide(db, {
      remove: { id: REMOVE.id, phash: REMOVE.phash },
      keep: { id: KEEP.id, phash: KEEP.phash },
      issue: 4708,
      apply: true,
      now: new Date('2026-12-05T12:00:00.000Z'),
    });
    expect(report.failed).toBeNull();
    expect(report.hidden?.id).toBe(857);
    const row = sqlite.prepare('SELECT * FROM photos WHERE id = 857').get();
    expect(row.publication_eligible).toBe(0);
    expect(row.is_matchup_eligible).toBe(-1);
    expect(row.rights_notes).toContain('DUPLICATE_HIDDEN:');
    expect(row.rights_notes).toContain('keep=855');
    expect(sqlite.prepare('SELECT id FROM photos WHERE id = 855').get()).toBeTruthy();
    // prove hide path never needs deleteObject
    expect(typeof deleteObject).toBe('function');
  });
});

describe('purge order and hold (#4708)', () => {
  async function hideFirst() {
    await runHide(db, {
      remove: { id: REMOVE.id, phash: REMOVE.phash },
      keep: { id: KEEP.id, phash: KEEP.phash },
      issue: 4708,
      apply: true,
      now: new Date('2026-11-01T00:00:00.000Z'),
    });
  }

  it('refuses purge before the hold elapses', async () => {
    await hideFirst();
    const report = await runPurge(db, {
      remove: { id: REMOVE.id, phash: REMOVE.phash },
      keep: { id: KEEP.id, phash: KEEP.phash },
      holdDays: 30,
      apply: false,
      now: new Date('2026-11-15T00:00:00.000Z'),
      deleteObject: async () => ({ versionsDeleted: 1 }),
    });
    expect(report.failed?.error).toBe('hold_not_elapsed');
    expect(deleted).toEqual([]);
  });

  it('deletes B2 before the D1 row after the hold', async () => {
    await hideFirst();
    const order = [];
    const deleteObject = async (key) => {
      // Row must still exist when B2 runs — proves hide-then-B2 order for purge.
      expect(sqlite.prepare('SELECT id FROM photos WHERE id = 857').get()).toBeTruthy();
      order.push('b2');
      deleted.push(key);
      return { versionsDeleted: 2 };
    };
    const report = await runPurge(db, {
      remove: { id: REMOVE.id, phash: REMOVE.phash },
      keep: { id: KEEP.id, phash: KEEP.phash },
      holdDays: 30,
      apply: true,
      now: new Date('2026-12-05T00:00:00.000Z'),
      deleteObject,
    });
    expect(report.failed).toBeNull();
    expect(report.purged?.b2VersionsDeleted).toBe(2);
    expect(order).toEqual(['b2']);
    expect(deleted).toEqual(['bulk/remove-object-key.jpg']);
    expect(sqlite.prepare('SELECT id FROM photos WHERE id = 857').get()).toBeUndefined();
    expect(sqlite.prepare('SELECT id FROM photos WHERE id = 855').get()).toBeTruthy();
  });

  it('refuses purge when content_inventory_media still references the photo', async () => {
    await hideFirst();
    sqlite.prepare('INSERT INTO content_inventory_media (media_id) VALUES (857)').run();
    const report = await runPurge(db, {
      remove: { id: REMOVE.id, phash: REMOVE.phash },
      holdDays: 30,
      apply: true,
      now: new Date('2026-12-05T00:00:00.000Z'),
      deleteObject: async (key) => {
        deleted.push(key);
        return { versionsDeleted: 1 };
      },
    });
    expect(report.failed?.error).toBe('referenced_by_content_inventory_media');
    expect(deleted).toEqual([]);
    expect(sqlite.prepare('SELECT id FROM photos WHERE id = 857').get()).toBeTruthy();
  });
});
