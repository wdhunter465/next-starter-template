import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  applyPlan,
  classifyContentItem,
  classifyPhoto,
  isEigSource,
  loadEigTerms,
  planBackfill,
  runCli,
  stripTriggers,
} from '../scripts/migrations/use-decision-backfill-5786.mjs';

function migrate() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return db;
}

function insertContentItem(db, candidateId, extra = {}) {
  db.prepare(
    `INSERT INTO content_items (
      candidate_id, input_stream, title, source_url, source_name, source_domain, source_type,
      content_type, summary, rights_status, source_trust_status, relevance_status, review_status,
      publication_status, privacy_flag, privacy_review_status, review_priority, source_owner
    ) VALUES (?, 'admin_seed', ?, 'https://example.test/x', 'Example', 'example.test', 'other',
      'story', 'summary', ?, 'trusted', 'relevant', 'approved_internal_reference',
      'not_ready', ?, 'not_applicable', 'normal', ?)`,
  ).run(
    candidateId,
    candidateId,
    extra.rights_status ?? 'unknown',
    extra.privacy_flag ?? 'none',
    extra.source_owner ?? null,
  );
  const id = db.prepare('SELECT id FROM content_items WHERE candidate_id = ?').get(candidateId).id;
  db.prepare('DELETE FROM content_use_decision WHERE content_item_id = ?').run(id);
  if (extra.curator_decision) {
    db.prepare('UPDATE content_items SET curator_decision = ? WHERE id = ?').run(extra.curator_decision, id);
  }
  if (extra.lifecycle_state) {
    db.prepare('UPDATE content_items SET lifecycle_state = ? WHERE id = ?').run(extra.lifecycle_state, id);
  }
  return id;
}

function insertPhoto(db, extra = {}) {
  db.prepare("INSERT INTO photos (url, rights_hold, rights_hold_reason, reviewed_by) VALUES (?, ?, ?, ?)").run(
    extra.url ?? `https://example.test/${Math.random()}.jpg`,
    extra.rights_hold ?? 0,
    extra.rights_hold_reason ?? null,
    extra.reviewed_by ?? null,
  );
  const id = db.prepare('SELECT id FROM photos ORDER BY id DESC LIMIT 1').get().id;
  db.prepare('DELETE FROM content_use_decision WHERE photo_id = ?').run(id);
  return id;
}

function decisionForItem(db, id) {
  return db.prepare('SELECT * FROM content_use_decision WHERE content_item_id = ?').get(id);
}

describe('use-decision backfill (#6199 / #5786)', () => {
  it('classifies the default existing record as pending/granted permit', () => {
    expect(classifyContentItem({ rights_status: 'unknown', privacy_flag: 'none' }).group).toBe('permit');
  });

  it('rule: recorded denial and minors carry over as denied', () => {
    expect(classifyContentItem({ privacy_flag: 'minors' }).identifies_minor).toBe(1);
    expect(classifyContentItem({ rights_status: 'copyright_restricted' }).group).toBe('denied');
    expect(
      classifyContentItem({ rights_status: 'unknown' }, { evidence: [{ usage_decision: 'deny', has_conditions: 0 }] }).group,
    ).toBe('denied');
  });

  it('rule: Eig content is website-only', () => {
    const d = classifyContentItem({ source_owner: 'Jonathan Eig', rights_status: 'unknown', privacy_flag: 'none' });
    expect(d.group).toBe('website-only');
    expect(d.approved_use).toBe('Website Only');
  });

  it('rule: LGFC-owned content is granted/granted with no_permission_needed', () => {
    const d = classifyContentItem({ rights_status: 'lgfc_owned_confirmed', privacy_flag: 'none' });
    expect(d.written_permission).toBe('granted');
    expect(d.interim_status).toBe('granted');
    expect(d.no_permission_needed).toBe(1);
  });

  it('photos on rights_hold backfill as denied', () => {
    expect(classifyPhoto({ rights_hold: 1 }).group).toBe('denied');
  });

  it('inserts missing rows, never overwrites, and a second run inserts nothing', () => {
    const db = migrate();
    const permitId = insertContentItem(db, 'bf-permit');
    const denyId = insertContentItem(db, 'bf-deny', { rights_status: 'blocked' });
    const eigId = insertContentItem(db, 'bf-eig', { source_owner: 'Jonathan Eig' });
    const ownedId = insertContentItem(db, 'bf-owned', { rights_status: 'lgfc_owned_confirmed' });
    const photoId = insertPhoto(db, { rights_hold: 0 });

    const first = planBackfill(db);
    expect(first.counts.permit).toBeGreaterThanOrEqual(2);
    expect(applyPlan(db, first.planned)).toBe(first.planned.length);

    expect(decisionForItem(db, permitId)).toMatchObject({
      written_permission: 'pending',
      interim_status: 'granted',
    });
    expect(decisionForItem(db, denyId).written_permission).toBe('denied');
    expect(decisionForItem(db, eigId).approved_use).toBe('Website Only');
    expect(decisionForItem(db, eigId).permitted_social).toBe(0);
    expect(decisionForItem(db, ownedId)).toMatchObject({
      written_permission: 'granted',
      no_permission_needed: 1,
    });
    expect(db.prepare('SELECT written_permission FROM content_use_decision WHERE photo_id = ?').get(photoId).written_permission).toBe(
      'pending',
    );

    db.prepare("UPDATE content_use_decision SET notes = 'keep-me' WHERE content_item_id = ?").run(permitId);
    const second = planBackfill(db);
    expect(second.planned).toEqual([]);
    expect(applyPlan(db, second.planned)).toBe(0);
    expect(decisionForItem(db, permitId).notes).toBe('keep-me');
    db.close();
  });
});

describe('Eig contains-terms (#6248 / #5865)', () => {
  const base = { rights_status: 'unknown', privacy_flag: 'none' };

  it('reads the terms from social_excluded_source_terms', () => {
    expect(loadEigTerms()).toEqual(expect.arrayContaining(['Luckiest Man', 'Jonathan Eig']));
  });

  it.each([
    ['source_owner', 'jonathan eig'],
    ['source_owner', 'Jonathan Eig / publisher'],
    ['source_name', 'Luckiest Man: The Life and Death of Lou Gehrig'],
    ['source_url', 'https://example.test/books?title=Luckiest Man'],
    ['source_metadata', '{"author":"JONATHAN EIG","work":"book"}'],
  ])('%s = %s backfills website-only', (field, value) => {
    const d = classifyContentItem({ ...base, [field]: value });
    expect(d.group).toBe('website-only');
    expect(d.approved_use).toBe('Website Only');
  });

  it('the farewell speech phrase is not Eig', () => {
    expect(classifyContentItem({ ...base, source_name: 'Luckiest man on the face of the earth (1939 speech)' }).group).toBe(
      'permit',
    );
  });

  it('a recorded denial still outranks Eig website-only', () => {
    expect(classifyContentItem({ ...base, source_owner: 'Jonathan Eig', rights_status: 'blocked' }).group).toBe('denied');
  });

  it('an empty term list never matches', () => {
    expect(isEigSource({ source_owner: 'Jonathan Eig' }, [])).toBe(false);
  });
});

describe('--load-sql planning for the #6248 workflow', () => {
  function exportDump() {
    const schema = readdirSync('migrations')
      .filter((n) => n.endsWith('.sql'))
      .sort()
      .map((f) => readFileSync(`migrations/${f}`, 'utf8'))
      .join('\n');
    const db = migrate();
    insertContentItem(db, 'ls-permit');
    insertContentItem(db, 'ls-eig', { source_owner: 'Jonathan Eig / publisher' });
    const rows = db.prepare('SELECT candidate_id, source_owner FROM content_items').all();
    db.close();
    const inserts = rows.map(
      (r) => `INSERT INTO content_items (
        candidate_id, input_stream, title, source_url, source_name, source_domain, source_type, content_type, summary,
        rights_status, source_trust_status, relevance_status, review_status, publication_status, privacy_flag,
        privacy_review_status, review_priority, source_owner
      ) VALUES ('${r.candidate_id}', 'admin_seed', '${r.candidate_id}', 'https://example.test/x', 'Example', 'example.test',
        'other', 'story', 'summary', 'unknown', 'trusted', 'relevant', 'approved_internal_reference', 'not_ready', 'none',
        'not_applicable', 'normal', ${r.source_owner ? `'${r.source_owner}'` : 'NULL'});`,
    );
    const existing = `INSERT INTO content_use_decision (
      content_item_id, written_permission, interim_status, approved_use, permitted_website, permitted_social
    ) SELECT id, 'granted', 'granted', 'ALL', 1, 1 FROM content_items WHERE candidate_id = 'ls-permit';`;
    return `${schema}\n${inserts.join('\n')}\n${existing}\n`;
  }

  it('strips triggers so loading the dump adds no decision rows', () => {
    const sql = 'CREATE TABLE t (a);\nCREATE TRIGGER x AFTER INSERT ON t\nBEGIN\n  SELECT 1;\nEND;\nINSERT INTO t VALUES (1);';
    expect(stripTriggers(sql)).not.toMatch(/TRIGGER/);
    expect(stripTriggers(sql)).toContain('INSERT INTO t VALUES (1);');
  });

  it('plans from an export dump and writes the SQL file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bf-6248-'));
    const dump = join(dir, 'export.sql');
    const out = join(dir, 'plan.sql');
    writeFileSync(dump, exportDump());
    const logs = [];
    const code = runCli(['--load-sql', dump, '--sql-out', out], { log: (m) => logs.push(m), error: (m) => logs.push(m) });
    expect(code).toBe(0);
    const summary = JSON.parse(logs[0]);
    expect(summary.mode).toBe('dry-run');
    expect(summary.counts['website-only']).toBe(1);
    expect(summary.counts.skipped_existing).toBe(1);
    const sql = readFileSync(out, 'utf8');
    expect(sql.match(/INSERT INTO content_use_decision/g)).toHaveLength(summary.planned);
    expect(sql).toContain('WHERE NOT EXISTS');
    expect(summary.denied_by_reason).toEqual({
      minors: 0,
      recorded_denial: 0,
      grant_denial: 0,
      removal: 0,
      rights_hold: 0,
    });
    expect(summary.eig_matches).toBe(1);
    expect(summary.lgfc_owned_confirmed).toBe(0);
  });

  it('reports denied reasons, Eig matches, and lgfc_owned_confirmed counts', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE content_items (
        id INTEGER PRIMARY KEY, source_owner TEXT, source_name TEXT, source_url TEXT, source_metadata TEXT,
        rights_status TEXT, privacy_flag TEXT, curator_decision TEXT, lifecycle_state TEXT, deleted_at TEXT,
        outcome_basis TEXT, cmg_permission TEXT, mlb_permission TEXT, yankees_permission TEXT, privacy_status TEXT,
        source_domain TEXT, content_type TEXT
      );
      CREATE TABLE photos (
        id INTEGER PRIMARY KEY, rights_hold INTEGER, rights_hold_reason TEXT, rights_status TEXT, reviewed_by TEXT
      );
      CREATE TABLE permission_grants (
        party TEXT, status TEXT, scope_type TEXT, scope_value TEXT, revoked_at TEXT,
        effective_from TEXT, effective_until TEXT
      );
      CREATE TABLE rights_evidence (content_item_id INTEGER, usage_decision TEXT, has_conditions INTEGER);
      CREATE TABLE content_use_decision (id INTEGER PRIMARY KEY, content_item_id INTEGER, photo_id INTEGER);
      INSERT INTO content_items (id, rights_status, privacy_flag, lifecycle_state) VALUES
        (1, 'unknown', 'minors', 'active'),
        (2, 'blocked', 'none', 'active'),
        (3, 'unknown', 'none', 'active'),
        (4, 'unknown', 'none', 'active'),
        (5, 'blocked', 'none', 'active'),
        (6, 'lgfc_owned_confirmed', 'none', 'active'),
        (7, 'unknown', 'none', 'active');
      UPDATE content_items SET curator_decision = 'delete' WHERE id = 3;
      UPDATE content_items SET source_owner = 'Jonathan Eig' WHERE id IN (4, 5);
      INSERT INTO photos (id, rights_hold, rights_status) VALUES
        (1, 0, 'lgfc_owned_confirmed'),
        (2, 1, 'unreviewed');
      INSERT INTO permission_grants (party, status, scope_type, scope_value)
        VALUES ('mlb', 'denied', 'content_item', '7');
    `);

    const plan = planBackfill(db, '2026-12-21T00:00:00.000Z', { eigTerms: ['Jonathan Eig'] });
    expect(plan.counts.denied).toBe(6);
    expect(plan.denied_by_reason).toEqual({
      minors: 1,
      recorded_denial: 2,
      grant_denial: 1,
      removal: 1,
      rights_hold: 1,
    });
    expect(plan.eig_matches).toBe(2);
    expect(plan.lgfc_owned_confirmed).toBe(2);
    expect(plan.counts['website-only']).toBe(1);
    expect(plan.counts['granted/granted']).toBe(2);
    db.close();
  });

  it('loads a partial dump whose content_items row references content_inventory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bf-6248-fk-'));
    const dump = join(dir, 'export.sql');
    const out = join(dir, 'plan.sql');
    writeFileSync(
      dump,
      [
        'PRAGMA foreign_keys=ON;',
        'CREATE TABLE content_items (',
        '  id INTEGER PRIMARY KEY,',
        '  candidate_id TEXT,',
        '  source_owner TEXT,',
        '  source_name TEXT,',
        '  source_url TEXT,',
        '  rights_status TEXT,',
        '  privacy_flag TEXT,',
        '  content_inventory_id INTEGER REFERENCES content_inventory(id)',
        ');',
        'CREATE TABLE photos (id INTEGER PRIMARY KEY, source TEXT, source_url TEXT, rights_status TEXT, reviewed_by TEXT, removal_flagged_at TEXT, identifies_minor INTEGER);',
        'CREATE TABLE permission_grants (id INTEGER PRIMARY KEY);',
        'CREATE TABLE rights_evidence (id INTEGER PRIMARY KEY, content_item_id INTEGER, rights_holder TEXT);',
        'CREATE TABLE content_use_decision (id INTEGER PRIMARY KEY, content_item_id INTEGER, photo_id INTEGER);',
        "INSERT INTO content_items (id, candidate_id, source_owner, source_name, source_url, rights_status, privacy_flag, content_inventory_id) VALUES (1, 'fk-1', NULL, 'Example', 'https://example.test/x', 'unknown', 'none', 9);",
        '',
      ].join('\n'),
    );
    const logs = [];
    const code = runCli(['--load-sql', dump, '--sql-out', out], { log: (m) => logs.push(m), error: (m) => logs.push(m) });
    expect(code).toBe(0);
    const summary = JSON.parse(logs[0]);
    expect(summary.planned).toBe(1);
  });

  it('refuses --apply with --load-sql', () => {
    const errors = [];
    expect(runCli(['--load-sql', 'x.sql', '--apply'], { log: () => {}, error: (m) => errors.push(m) })).toBe(2);
    expect(errors[0]).toContain('--sql-out');
  });
});
