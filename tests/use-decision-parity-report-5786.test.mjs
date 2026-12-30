import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  GROUP_AGREE_DENY,
  GROUP_AGREE_PERMIT,
  GROUP_LEGACY_DENIES_MASTER_PERMITS,
  GROUP_LEGACY_PERMITS_MASTER_DENIES,
  GROUP_OVERRIDE,
  REPORT_GROUPS,
  buildParityReport,
  classifyComparison,
  legacyAnswer,
  photoLegacyAnswer,
  runCli,
} from '../scripts/migrations/use-decision-parity-report-5786.mjs';

const NOW = '2026-12-21T12:00:00.000Z';
const EIG_TERMS = ['Luckiest Man', 'Jonathan Eig'];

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
      'not_ready', 'none', 'not_applicable', 'normal', ?)`,
  ).run(candidateId, extra.title ?? candidateId, extra.rights_status ?? 'unknown', extra.source_owner ?? null);
  const id = db.prepare('SELECT id FROM content_items WHERE candidate_id = ?').get(candidateId).id;
  db.prepare('DELETE FROM content_use_decision WHERE content_item_id = ?').run(id);
  return id;
}

function insertPhoto(db, extra = {}) {
  db.prepare(
    `INSERT INTO photos (url, rights_hold, rights_hold_reason, reviewed_by, rights_status)
     VALUES (?, 0, NULL, NULL, ?)`,
  ).run(extra.url ?? `https://example.test/${Math.random()}.jpg`, extra.rights_status ?? 'unreviewed');
  const id = db.prepare('SELECT id FROM photos ORDER BY id DESC LIMIT 1').get().id;
  db.prepare('DELETE FROM content_use_decision WHERE photo_id = ?').run(id);
  return id;
}

function insertDecision(db, { kind, id, written, interim, approvedUse = 'ALL', website = 1, social = 1, extra = {} }) {
  const itemCol = kind === 'photo' ? 'photo_id' : 'content_item_id';
  db.prepare(
    `INSERT INTO content_use_decision (
      ${itemCol}, written_permission, interim_status, approved_use,
      permitted_website, permitted_social, override_kind, override_start, override_end,
      override_admin, override_reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    written,
    interim,
    approvedUse,
    website,
    social,
    extra.override_kind ?? null,
    extra.override_start ?? null,
    extra.override_end ?? null,
    extra.override_admin ?? null,
    extra.override_reason ?? null,
  );
}

function countDecisions(db) {
  return db.prepare('SELECT COUNT(*) AS n FROM content_use_decision').get().n;
}

describe('use-decision parity report (#6201 / #5786)', () => {
  it('names every required group', () => {
    expect(REPORT_GROUPS).toEqual([
      'agree-permit',
      'agree-deny',
      'legacy permits / master denies',
      'legacy denies / master permits',
      'override',
    ]);
  });

  it('classifies agree-permit, agree-deny, both difference groups, and override', () => {
    expect(classifyComparison({ legacy: 'permit', master: 'permit', override: null })).toBe(GROUP_AGREE_PERMIT);
    expect(classifyComparison({ legacy: 'deny', master: 'deny', override: null })).toBe(GROUP_AGREE_DENY);
    expect(classifyComparison({ legacy: 'permit', master: 'deny', override: null })).toBe(
      GROUP_LEGACY_PERMITS_MASTER_DENIES,
    );
    expect(classifyComparison({ legacy: 'deny', master: 'permit', override: null })).toBe(
      GROUP_LEGACY_DENIES_MASTER_PERMITS,
    );
    expect(classifyComparison({ legacy: 'permit', master: 'permit', override: 'permit' })).toBe(GROUP_OVERRIDE);
  });

  it('uses the live photo and social legacy answers', () => {
    expect(photoLegacyAnswer({ rights_status: 'unreviewed' })).toBe('permit');
    expect(photoLegacyAnswer({ rights_status: 'blocked' })).toBe('deny');
    expect(legacyAnswer({ kind: 'content_item', row: { source_owner: 'Staff' }, channel: 'website' })).toBe('permit');
    expect(
      legacyAnswer({
        kind: 'content_item',
        row: { source_owner: 'Jonathan Eig', title: 'Luckiest Man excerpt' },
        channel: 'social',
        eigTerms: EIG_TERMS,
      }),
    ).toBe('deny');
  });

  it('builds each group from fixtures and lists every difference', () => {
    const db = migrate();

    const agreePermitId = insertContentItem(db, 'pr-agree-permit');
    insertDecision(db, { kind: 'content_item', id: agreePermitId, written: 'pending', interim: 'granted' });

    const masterDenyId = insertContentItem(db, 'pr-master-deny');
    insertDecision(db, { kind: 'content_item', id: masterDenyId, written: 'denied', interim: 'denied' });

    const eigId = insertContentItem(db, 'pr-eig', { source_owner: 'Jonathan Eig', title: 'Luckiest Man' });
    insertDecision(db, {
      kind: 'content_item',
      id: eigId,
      written: 'pending',
      interim: 'granted',
      approvedUse: 'Website Only',
      website: 1,
      social: 0,
    });

    const overrideId = insertContentItem(db, 'pr-override');
    insertDecision(db, {
      kind: 'content_item',
      id: overrideId,
      written: 'denied',
      interim: 'granted',
      extra: {
        override_kind: 'permit',
        override_start: '2026-12-01T00:00:00.000Z',
        override_end: '2026-12-31T00:00:00.000Z',
        override_admin: 'admin',
        override_reason: 'D3 fixture',
      },
    });

    const agreeDenyPhoto = insertPhoto(db, { rights_status: 'blocked' });
    insertDecision(db, { kind: 'photo', id: agreeDenyPhoto, written: 'denied', interim: 'denied' });

    const legacyDenyMasterPermit = insertPhoto(db, { rights_status: 'copyright_restricted' });
    insertDecision(db, { kind: 'photo', id: legacyDenyMasterPermit, written: 'granted', interim: 'granted' });

    const before = countDecisions(db);
    const report = buildParityReport(db, { nowIso: NOW, eigTerms: EIG_TERMS });
    expect(countDecisions(db)).toBe(before);

    expect(report.mode).toBe('read-only');
    expect(report.counts[GROUP_AGREE_PERMIT]).toBeGreaterThanOrEqual(1);
    expect(report.counts[GROUP_AGREE_DENY]).toBeGreaterThanOrEqual(1);
    expect(report.counts[GROUP_LEGACY_PERMITS_MASTER_DENIES]).toBeGreaterThanOrEqual(1);
    expect(report.counts[GROUP_LEGACY_DENIES_MASTER_PERMITS]).toBeGreaterThanOrEqual(1);
    expect(report.counts[GROUP_OVERRIDE]).toBeGreaterThanOrEqual(1);

    const masterDeny = report.differences.find(
      (row) => row.kind === 'content_item' && row.id === masterDenyId && row.channel === 'website',
    );
    expect(masterDeny).toMatchObject({
      group: GROUP_LEGACY_PERMITS_MASTER_DENIES,
      legacy: 'permit',
      master: 'deny',
      explained: true,
      error: false,
    });
    expect(masterDeny.reason).toBeTruthy();

    const photoDiff = report.differences.find(
      (row) => row.kind === 'photo' && row.id === legacyDenyMasterPermit && row.channel === 'website',
    );
    expect(photoDiff).toMatchObject({
      group: GROUP_LEGACY_DENIES_MASTER_PERMITS,
      legacy: 'deny',
      master: 'permit',
    });
    expect(photoDiff.reason).toBeTruthy();

    expect(report.surfaces.photos).toBeTruthy();
    expect(report.surfaces.stories).toBeTruthy();
    expect(report.surfaces.social).toBeTruthy();
    db.close();
  });

  it('refuses --apply and does not open Production', () => {
    const errors = [];
    const io = { log() {}, error(msg) { errors.push(msg); } };
    expect(runCli(['--apply', '--db', ':memory:'], io)).toBe(2);
    expect(errors.join(' ')).toMatch(/read-only/);
    errors.length = 0;
    expect(runCli(['--target', 'production', '--db', ':memory:'], io)).toBe(2);
    expect(errors.join(' ')
      ).toMatch(/Production/);
  });

  it('loads under Node without ERR_MODULE_NOT_FOUND', () => {
    const result = spawnSync(process.execPath, ['scripts/migrations/use-decision-parity-report-5786.mjs'], {
      encoding: 'utf8',
    });
    expect(`${result.stderr}${result.stdout}`).not.toMatch(/ERR_MODULE_NOT_FOUND/);
    expect(result.status).toBe(2);
  });
});
