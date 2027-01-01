#!/usr/bin/env node
/**
 * Shadow-difference report for daily review (#6210 / #5786 phase 3.6).
 *
 * Read-only. Reads use_decision_shadow_log and prints Markdown: per surface and
 * channel, each disagreement with asset id and kind, legacy answer, master
 * answer, master reason, hit_count, first and last seen, and a proposed
 * classification. The header states the soak day number, the count of new
 * disagreements since yesterday, whether the day is clean, and whether the day
 * counts toward the 2-day soak.
 *
 * Classification uses the answers already stored on the log row. This script
 * does not re-decide permit or deny. It never clears, updates, or deletes a
 * shadow-log row. Remote D1 is not opened here.
 *
 * Usage:
 *   node scripts/ops/use-decision-shadow-report-5786.mjs --db ./local.sqlite
 *   node scripts/ops/use-decision-shadow-report-5786.mjs --load-sql ./d1-export.sql
 */

import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

import { assertSelectOnly } from './archive-report-lib.mjs';

// Product Authority, 2026-12-27: 2 clean days, then go (was 5).
export const SOAK_DAYS = 2;
export const CLASS_EXPLAINED = 'explained';
export const CLASS_BUG = 'bug';

export const REPORT_SQL = `SELECT surface, asset_kind, asset_id, channel,
       legacy_answer, master_answer, master_reason, hit_count, first_seen, last_seen
  FROM use_decision_shadow_log
 ORDER BY surface, channel, asset_kind, asset_id, id`;

const WRITE_FLAGS = new Set(['--apply', '--clear', '--update', '--delete']);

/**
 * Assets Product Authority accepted as explained on 2026-12-27 ("Just pick & go", #6042): unreviewed
 * photos under a rights hold and stories with no linked item. Legacy permits them; the master is stricter
 * and they go dark at cutover until reviewed or linked. An explicit list, so any other asset is still judged
 * on its recorded reason.
 */
export const EXPLAINED_ASSETS = [
  { kind: 'photo', from: 854, to: 854 },
  { kind: 'photo', from: 9401, to: 9772 },
  { kind: 'story', from: 9401, to: 9404 },
];

export function isExplainedAsset(row) {
  const id = Number(row?.asset_id);
  return EXPLAINED_ASSETS.some((a) => a.kind === row?.asset_kind && id >= a.from && id <= a.to);
}

/** Recorded master reasons that explain a stricter master answer. */
const EXPLAINED_REASON_PATTERNS = [
  /^pending$/i,
  /^no_decision_row$/i,
  /^identifies_minor$/i,
  /^channel_excluded$/i,
  /^owner_ceiling$/i,
  /^removal_flagged$/i,
  /^override_deny$/i,
  /\bpending\b/i,
  /\bminor\b/i,
  /\bexpired\b/i,
  /\bwebsite[- ]only\b/i,
  /\beig\b/i,
];

export function utcDate(iso) {
  const text = String(iso ?? '');
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

export function addUtcDays(day, delta) {
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return new Date(ms + delta * 86400000).toISOString().slice(0, 10);
}

export function daysBetween(startDay, endDay) {
  const a = Date.parse(`${startDay}T00:00:00.000Z`);
  const b = Date.parse(`${endDay}T00:00:00.000Z`);
  return Math.round((b - a) / 86400000);
}

export function recordedReason(reason) {
  return String(reason ?? '').trim();
}

export function isExplainedReason(reason) {
  const text = recordedReason(reason);
  if (!text) return false;
  return EXPLAINED_REASON_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Proposed classification for one stored disagreement.
 * legacy deny / master permit is always bug.
 * A missing reason is always bug.
 * Master stricter (legacy permit, master deny or pending) with a recorded
 * explaining reason is explained.
 */
export function classifyDisagreement(row) {
  const legacy = row?.legacy_answer;
  const master = row?.master_answer;
  if (legacy === 'deny' && master === 'permit') return CLASS_BUG;
  const masterStricter = legacy === 'permit' && (master === 'deny' || master === 'pending');
  if (masterStricter && isExplainedAsset(row)) return CLASS_EXPLAINED;
  if (!recordedReason(row?.master_reason)) return CLASS_BUG;
  if (masterStricter && isExplainedReason(row.master_reason)) return CLASS_EXPLAINED;
  return CLASS_BUG;
}

export const COLLAPSE_AFTER = 60;

export function isNewSinceYesterday(row, today) {
  const first = utcDate(row?.first_seen);
  if (!first) return false;
  return first >= addUtcDays(today, -1);
}

export function soakDayNumber(today, soakStart) {
  if (!soakStart) return 0;
  return daysBetween(soakStart, today) + 1;
}

export function dayIsClean(rows, today) {
  return !rows.some((row) => utcDate(row.last_seen) === today && classifyDisagreement(row) === CLASS_BUG);
}

export function dayCountsTowardSoak({ soakDay, clean }) {
  return soakDay >= 1 && soakDay <= SOAK_DAYS && clean;
}

function tableExists(db, name) {
  const row = db.prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name);
  return Boolean(row);
}

export function readShadowRows(db) {
  if (!tableExists(db, 'use_decision_shadow_log')) return [];
  return db.prepare(assertSelectOnly(REPORT_SQL)).all();
}

export function fingerprintLog(db) {
  if (!tableExists(db, 'use_decision_shadow_log')) return 'missing';
  const row = db
    .prepare(
      assertSelectOnly(
        `SELECT COUNT(*) AS n, COALESCE(SUM(hit_count), 0) AS hits,
                COALESCE(MAX(last_seen), '') AS last_seen
           FROM use_decision_shadow_log`,
      ),
    )
    .get();
  return `${row.n}:${row.hits}:${row.last_seen}`;
}

export function resolveSoakStart(rows, soakStart) {
  if (soakStart) return soakStart;
  const dates = rows.map((row) => utcDate(row.first_seen)).filter(Boolean).sort();
  return dates[0] ?? null;
}

export function buildShadowReport(rows, { today, soakStart } = {}) {
  const reportDay = today ?? new Date().toISOString().slice(0, 10);
  const start = resolveSoakStart(rows, soakStart);
  const soakDay = soakDayNumber(reportDay, start);
  const classified = rows.map((row) => ({
    ...row,
    classification: classifyDisagreement(row),
  }));
  const newSinceYesterday = classified.filter((row) => isNewSinceYesterday(row, reportDay)).length;
  const clean = dayIsClean(classified, reportDay);
  const countsTowardSoak = dayCountsTowardSoak({ soakDay, clean });
  return {
    mode: 'read-only',
    today: reportDay,
    soakStart: start,
    soakDay,
    soakDays: SOAK_DAYS,
    newSinceYesterday,
    clean,
    countsTowardSoak,
    rows: classified,
  };
}

function groupKey(row) {
  return `${row.surface}\t${row.channel}`;
}

export function renderMarkdown(report) {
  const soakLabel = report.soakDay >= 1 ? String(report.soakDay) : 'not started';
  const lines = [
    '# Shadow-difference report',
    '',
    `- Report date: ${report.today}`,
    `- Soak day: ${soakLabel} of ${report.soakDays}`,
    `- Soak start: ${report.soakStart ?? 'not started'}`,
    `- New disagreements since yesterday: ${report.newSinceYesterday}`,
    `- Day clean: ${report.clean ? 'yes' : 'no'}`,
    `- Counts toward ${report.soakDays}-day soak: ${report.countsTowardSoak ? 'yes' : 'no'}`,
    '',
  ];

  if (report.rows.length === 0) {
    lines.push('No disagreements recorded.');
    lines.push('');
    return lines.join('\n');
  }

  // A long report is posted as one Issue comment and GitHub cuts a comment at 65,536 characters (#6413). Past
  // COLLAPSE_AFTER rows, only rows that matter are listed in full; unchanged explained rows become a count table.
  const collapse = report.rows.length > COLLAPSE_AFTER;
  const mattersToday = (row) =>
    row.classification !== CLASS_EXPLAINED ||
    isNewSinceYesterday(row, report.today) ||
    utcDate(row.last_seen) === report.today;
  const detailRows = collapse ? report.rows.filter(mattersToday) : report.rows;
  const collapsedRows = collapse ? report.rows.filter((row) => !mattersToday(row)) : [];

  const groups = new Map();
  for (const row of detailRows) {
    const key = groupKey(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  for (const [key, rows] of groups) {
    const [surface, channel] = key.split('\t');
    lines.push(`## ${surface} / ${channel}`);
    lines.push('');
    for (const row of rows) {
      lines.push(`- Asset: ${row.asset_kind} ${row.asset_id}`);
      lines.push(`  - Legacy answer: ${row.legacy_answer}`);
      lines.push(`  - Master answer: ${row.master_answer}`);
      lines.push(`  - Master reason: ${recordedReason(row.master_reason) || '(none)'}`);
      lines.push(`  - Hit count: ${row.hit_count}`);
      lines.push(`  - First seen: ${row.first_seen}`);
      lines.push(`  - Last seen: ${row.last_seen}`);
      lines.push(`  - Proposed classification: ${row.classification}`);
      lines.push('');
    }
  }

  if (collapsedRows.length > 0) {
    const counts = new Map();
    for (const row of collapsedRows) {
      const key = [groupKey(row).replace('\t', ' / '), row.asset_kind, row.legacy_answer, row.master_answer, recordedReason(row.master_reason) || '(none)'].join(' | ');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    lines.push(`## Unchanged explained rows (${collapsedRows.length}, not listed one by one)`);
    lines.push('');
    lines.push('Surface / channel | Kind | Legacy | Master | Reason | Rows');
    lines.push('--- | --- | --- | --- | --- | ---');
    for (const [key, n] of [...counts].sort((a, b) => b[1] - a[1])) lines.push(`${key} | ${n}`);
    lines.push('');
  }
  return lines.join('\n');
}

export function parseArgs(argv) {
  const options = {
    db: null,
    loadSql: null,
    today: new Date().toISOString().slice(0, 10),
    soakStart: null,
    apply: false,
    target: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (WRITE_FLAGS.has(arg)) options.apply = true;
    else if (arg === '--db') options.db = argv[++i];
    else if (arg === '--load-sql') options.loadSql = argv[++i];
    else if (arg === '--today') options.today = argv[++i];
    else if (arg === '--soak-start') options.soakStart = argv[++i];
    else if (arg === '--target') options.target = argv[++i];
    else if (arg === '--remote' || arg === '--local' || arg === '--database') {
      options.target = arg === '--remote' ? 'production' : options.target;
      if (arg !== '--remote') i += arg === '--database' ? 1 : 0;
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function stripTriggers(sql) {
  return String(sql).replace(/CREATE\s+TRIGGER[\s\S]*?END\s*;/gi, '');
}

export function runCli(argv = process.argv.slice(2), io = console) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    io.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  if (args.apply) {
    io.error('Shadow-difference report is read-only. Insert, update, delete, and clear are refused.');
    return 2;
  }
  if (args.target === 'production' || args.target === 'prod') {
    io.error('Production runs need Product Authority Go on the #5752 route. This script does not open Production.');
    return 2;
  }
  if (!args.db && !args.loadSql) {
    io.error('Pass --db <sqlite path> or --load-sql <d1 export>. Remote D1 is not opened by this script.');
    return 2;
  }

  const db = new DatabaseSync(args.db ?? ':memory:');
  try {
    if (args.loadSql) {
      db.exec('PRAGMA foreign_keys = OFF');
      const dump = stripTriggers(readFileSync(args.loadSql, 'utf8')).replace(
        /PRAGMA\s+foreign_keys\s*=\s*ON\s*;?/gi,
        'PRAGMA foreign_keys=OFF;',
      );
      db.exec(dump);
    }
    const before = fingerprintLog(db);
    const rows = readShadowRows(db);
    const report = buildShadowReport(rows, { today: args.today, soakStart: args.soakStart });
    const after = fingerprintLog(db);
    if (before !== after) {
      io.error('Shadow-difference report changed the log. Read-only invariant failed.');
      return 2;
    }
    io.log(renderMarkdown(report));
    return 0;
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(runCli());
}
