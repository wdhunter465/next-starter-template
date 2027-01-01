import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLASS_BUG,
  COLLAPSE_AFTER,
  CLASS_EXPLAINED,
  REPORT_SQL,
  buildShadowReport,
  classifyDisagreement,
  fingerprintLog,
  readShadowRows,
  renderMarkdown,
  runCli,
} from '../scripts/ops/use-decision-shadow-report-5786.mjs';

const TODAY = '2026-12-21';
const SCRIPT = 'scripts/ops/use-decision-shadow-report-5786.mjs';
const temps = [];

afterEach(() => {
  while (temps.length) rmSync(temps.pop(), { recursive: true, force: true });
});

function openLogDb() {
  const dir = mkdtempSync(join(tmpdir(), 'lgfc-6210-'));
  temps.push(dir);
  const path = join(dir, 'shadow.sqlite');
  const db = new DatabaseSync(path);
  db.exec(readFileSync('migrations/0120_use_decision_shadow_log_5786.sql', 'utf8'));
  return { db, path };
}

function insertRow(db, row) {
  db.prepare(
    `INSERT INTO use_decision_shadow_log
       (surface, asset_kind, asset_id, channel, legacy_answer, master_answer, master_reason,
        hit_count, first_seen, last_seen)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.surface,
    row.asset_kind,
    row.asset_id,
    row.channel,
    row.legacy_answer,
    row.master_answer,
    row.master_reason,
    row.hit_count ?? 1,
    row.first_seen,
    row.last_seen,
  );
}

describe('use-decision shadow-difference report (#6210 / #5786)', () => {
  it('always classifies legacy deny / master permit as bug', () => {
    expect(
      classifyDisagreement({
        legacy_answer: 'deny',
        master_answer: 'permit',
        master_reason: 'permit',
      }),
    ).toBe(CLASS_BUG);
    expect(
      classifyDisagreement({
        legacy_answer: 'deny',
        master_answer: 'permit',
        master_reason: 'override_permit',
      }),
    ).toBe(CLASS_BUG);
    expect(
      classifyDisagreement({
        legacy_answer: 'deny',
        master_answer: 'permit',
        master_reason: '',
      }),
    ).toBe(CLASS_BUG);
  });

  it('classifies a stricter master answer with a recorded reason as explained', () => {
    expect(
      classifyDisagreement({
        legacy_answer: 'permit',
        master_answer: 'pending',
        master_reason: 'pending',
      }),
    ).toBe(CLASS_EXPLAINED);
    expect(
      classifyDisagreement({
        legacy_answer: 'permit',
        master_answer: 'deny',
        master_reason: 'channel_excluded',
      }),
    ).toBe(CLASS_EXPLAINED);
    expect(
      classifyDisagreement({
        legacy_answer: 'permit',
        master_answer: 'deny',
        master_reason: 'identifies_minor',
      }),
    ).toBe(CLASS_EXPLAINED);
    expect(
      classifyDisagreement({
        legacy_answer: 'permit',
        master_answer: 'deny',
        master_reason: 'owner_ceiling expired',
      }),
    ).toBe(CLASS_EXPLAINED);
  });

  it('classifies a missing reason as bug', () => {
    expect(
      classifyDisagreement({
        legacy_answer: 'permit',
        master_answer: 'deny',
        master_reason: null,
      }),
    ).toBe(CLASS_BUG);
  });

  it('prints Markdown grouped by surface and channel with every required field', () => {
    const { db } = openLogDb();
    insertRow(db, {
      surface: 'photos-list',
      asset_kind: 'photo',
      asset_id: 11,
      channel: 'website',
      legacy_answer: 'permit',
      master_answer: 'deny',
      master_reason: 'identifies_minor',
      hit_count: 3,
      first_seen: '2026-12-20T08:00:00.000Z',
      last_seen: '2026-12-21T09:00:00.000Z',
    });
    insertRow(db, {
      surface: 'photos-list',
      asset_kind: 'photo',
      asset_id: 12,
      channel: 'website',
      legacy_answer: 'deny',
      master_answer: 'permit',
      master_reason: 'permit',
      hit_count: 1,
      first_seen: '2026-12-21T10:00:00.000Z',
      last_seen: '2026-12-21T10:00:00.000Z',
    });
    insertRow(db, {
      surface: 'social-queue',
      asset_kind: 'content_item',
      asset_id: 44,
      channel: 'social',
      legacy_answer: 'permit',
      master_answer: 'pending',
      master_reason: 'pending',
      hit_count: 2,
      first_seen: '2026-12-18T10:00:00.000Z',
      last_seen: '2026-12-19T10:00:00.000Z',
    });

    const before = fingerprintLog(db);
    const rows = readShadowRows(db);
    const report = buildShadowReport(rows, { today: TODAY, soakStart: '2026-12-20' });
    const markdown = renderMarkdown(report);
    expect(fingerprintLog(db)).toBe(before);

    expect(markdown).toContain('# Shadow-difference report');
    expect(markdown).toContain('- Soak day: 2 of 2');
    expect(markdown).toContain('- New disagreements since yesterday: 2');
    expect(markdown).toContain('- Day clean: no');
    expect(markdown).toContain('- Counts toward 2-day soak: no');
    expect(markdown).toContain('## photos-list / website');
    expect(markdown).toContain('## social-queue / social');
    expect(markdown).toContain('- Asset: photo 11');
    expect(markdown).toContain('Legacy answer: permit');
    expect(markdown).toContain('Master answer: deny');
    expect(markdown).toContain('Master reason: identifies_minor');
    expect(markdown).toContain('Hit count: 3');
    expect(markdown).toContain('First seen: 2026-12-20T08:00:00.000Z');
    expect(markdown).toContain('Last seen: 2026-12-21T09:00:00.000Z');
    expect(markdown).toContain('Proposed classification: explained');
    expect(markdown).toContain('- Asset: photo 12');
    expect(markdown).toContain('Proposed classification: bug');
    db.close();
  });

  it('marks a clean day as counting toward the 2-day soak', () => {
    const rows = [
      {
        surface: 'photos-get',
        asset_kind: 'photo',
        asset_id: 7,
        channel: 'website',
        legacy_answer: 'permit',
        master_answer: 'deny',
        master_reason: 'pending',
        hit_count: 1,
        first_seen: '2026-12-18T00:00:00.000Z',
        last_seen: '2026-12-21T12:00:00.000Z',
      },
    ];
    const report = buildShadowReport(rows, { today: TODAY, soakStart: '2026-12-20' });
    expect(report.soakDay).toBe(2);
    expect(report.clean).toBe(true);
    expect(report.countsTowardSoak).toBe(true);
    expect(renderMarkdown(report)).toContain('- Counts toward 2-day soak: yes');
  });

  it('classifies the 12-27 explained set as explained and anything else as before (#6352)', () => {
    const row = (kind, id, legacy, master, reason) => ({ asset_kind: kind, asset_id: id, legacy_answer: legacy, master_answer: master, master_reason: reason });
    expect(classifyDisagreement(row('photo', 9500, 'permit', 'deny', 'deny'))).toBe('explained');
    expect(classifyDisagreement(row('photo', 854, 'permit', 'deny', 'deny'))).toBe('explained');
    expect(classifyDisagreement(row('photo', 9408, 'permit', 'deny', 'den'))).toBe('explained');
    expect(classifyDisagreement(row('story', 9402, 'permit', 'pending', 'no_linked_item'))).toBe('explained');
    expect(classifyDisagreement(row('photo', 9773, 'permit', 'deny', 'deny'))).toBe('bug');
    expect(classifyDisagreement(row('story', 9405, 'permit', 'pending', 'no_linked_item'))).toBe('bug');
    expect(classifyDisagreement(row('photo', 9500, 'deny', 'permit', 'permit'))).toBe('bug');
  });

  it('stays read-only: SELECT only, and the log fingerprint does not change', () => {
    expect(REPORT_SQL.trim().startsWith('SELECT')).toBe(true);
    const source = readFileSync(SCRIPT, 'utf8');
    expect(source).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/);

    const { db, path } = openLogDb();
    insertRow(db, {
      surface: 'photos-media',
      asset_kind: 'photo',
      asset_id: 3,
      channel: 'website',
      legacy_answer: 'permit',
      master_answer: 'deny',
      master_reason: 'pending',
      first_seen: '2026-12-21T01:00:00.000Z',
      last_seen: '2026-12-21T01:00:00.000Z',
    });
    const before = fingerprintLog(db);
    const logs = [];
    const code = runCli(['--db', path, '--today', TODAY, '--soak-start', '2026-12-21'], {
      log(msg) {
        logs.push(msg);
      },
      error(msg) {
        logs.push(msg);
      },
    });
    expect(code).toBe(0);
    expect(fingerprintLog(db)).toBe(before);
    expect(logs.join('\n')).toContain('- Day clean: yes');
    expect(logs.join('\n')).toContain('- Counts toward 2-day soak: yes');
    db.close();
  });

  it('refuses writes and does not open Production', () => {
    const errors = [];
    const io = {
      log() {},
      error(msg) {
        errors.push(msg);
      },
    };
    expect(runCli(['--apply', '--db', ':memory:'], io)).toBe(2);
    expect(errors.join(' ')).toMatch(/read-only/);
    errors.length = 0;
    expect(runCli(['--clear', '--db', ':memory:'], io)).toBe(2);
    expect(errors.join(' ')).toMatch(/read-only/);
    errors.length = 0;
    expect(runCli(['--target', 'production', '--db', ':memory:'], io)).toBe(2);
    expect(errors.join(' ')).toMatch(/Production/);
    errors.length = 0;
    expect(runCli(['--remote'], io)).toBe(2);
    expect(errors.join(' ')).toMatch(/Production|Remote D1/);
  });
});

describe('long reports stay under the Issue comment limit (#6413)', () => {
  const row = (id, extra = {}) => ({
    surface: 'photo-media',
    channel: 'website',
    asset_kind: 'photo',
    asset_id: id,
    legacy_answer: 'permit',
    master_answer: 'deny',
    master_reason: 'pending',
    hit_count: 3,
    first_seen: '2026-12-26T18:26:25.000Z',
    last_seen: '2026-12-27T12:00:00.000Z',
    ...extra,
  });

  it('lists new, non-explained and last-seen-today rows in full and collapses the rest', () => {
    const rows = Array.from({ length: 300 }, (_, i) => row(1000 + i));
    rows.push(row(9990, { first_seen: '2026-12-31T09:00:00.000Z', last_seen: '2026-12-31T09:00:00.000Z' }));
    rows.push(row(9991, { legacy_answer: 'deny', master_answer: 'permit', first_seen: '2026-12-20T09:00:00.000Z', last_seen: '2026-12-31T10:00:00.000Z' }));
    const report = buildShadowReport(rows, { today: '2026-12-31', soakStart: '2026-12-28' });
    const markdown = renderMarkdown(report);
    expect(rows.length).toBeGreaterThan(COLLAPSE_AFTER);
    expect(markdown.length).toBeLessThan(60000);
    expect(markdown).toContain('- New disagreements since yesterday: 1');
    expect(markdown).toContain('- Asset: photo 9990');
    expect(markdown).toContain('- Asset: photo 9991');
    expect(markdown).not.toContain('- Asset: photo 1000\n');
    expect(markdown).toContain('## Unchanged explained rows (300, not listed one by one)');
  });

  it('renders a small report exactly as before', () => {
    const report = buildShadowReport([row(1), row(2)], { today: '2026-12-31', soakStart: '2026-12-28' });
    const markdown = renderMarkdown(report);
    expect(markdown).toContain('- Asset: photo 1');
    expect(markdown).not.toContain('Unchanged explained rows');
  });
});
