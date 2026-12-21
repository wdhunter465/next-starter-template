#!/usr/bin/env node
/**
 * Social queue shadow check (#6209 / #5786 phase 3.4).
 *
 * Read-only against the social queue and schedule draft. For every queued or
 * scheduled row that cites a content item or photo, compare the interim Eig
 * guard (legacy) with the master answer for channel social, using the same
 * shadowCompare logic and log table already on main.
 *
 * Sends nothing and changes no queue row. Writes, if any, go only to the
 * shadow log, and only when the existing shadow rules allow that write
 * (USE_DECISION_SHADOW is "on"). Also reports any scheduled row whose asset
 * has no decision row.
 *
 * Usage:
 *   node scripts/ops/social-shadow-check-5786.mjs --db ./local.sqlite
 *   node scripts/ops/social-shadow-check-5786.mjs --load-sql ./d1-export.sql
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_QUEUE,
  DEFAULT_SCHEDULE_DRAFT,
  excludedSourceTerms,
  findExcludedTermInPost,
  haystackHitsExcludedTerm,
} from './social-post-queue.mjs';
import {
  isDisagreement,
  isUseDecisionShadowEnabled,
  resolveMasterAnswer,
  shadowCompare,
} from '../../functions/_lib/use-decision-shadow.ts';

export const SURFACE = 'social-shadow-check';
export const CHANNEL = 'social';
export const GROUP_AGREE_PERMIT = 'agree-permit';
export const GROUP_AGREE_DENY = 'agree-deny';
export const GROUP_LEGACY_PERMITS_MASTER_DENIES = 'legacy permits / master denies';
export const GROUP_LEGACY_DENIES_MASTER_PERMITS = 'legacy denies / master permits';

export const REPORT_GROUPS = [
  GROUP_AGREE_PERMIT,
  GROUP_AGREE_DENY,
  GROUP_LEGACY_PERMITS_MASTER_DENIES,
  GROUP_LEGACY_DENIES_MASTER_PERMITS,
];

const PHOTO_SOURCE = /^b2:photo:(\d+)$/i;
const STORY_SOURCE = /^d1:story:(.+)$/i;

export function emptyCounts() {
  return Object.fromEntries(REPORT_GROUPS.map((group) => [group, 0]));
}

export function classifyComparison(legacy, masterAnswer) {
  if (legacy === 'permit' && masterAnswer === 'permit') return GROUP_AGREE_PERMIT;
  if (legacy !== 'permit' && masterAnswer !== 'permit') return GROUP_AGREE_DENY;
  if (legacy === 'permit' && masterAnswer !== 'permit') return GROUP_LEGACY_PERMITS_MASTER_DENIES;
  return GROUP_LEGACY_DENIES_MASTER_PERMITS;
}

function fileFingerprint(path) {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return null;
  }
}

function tableExists(db, name) {
  const row = db.prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name);
  return Boolean(row);
}

function safeGet(db, sql, params = []) {
  try {
    return db.prepare(sql).get(...params) ?? null;
  } catch {
    return null;
  }
}

function asPositiveInt(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** D1-shaped adapter over node:sqlite, matching the existing shadow tests. */
export function d1FromSqlite(sqlite) {
  return {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...values) {
          args = values;
          return stmt;
        },
        async first() {
          return sqlite.prepare(sql).get(...args) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...args) };
        },
        async run() {
          return sqlite.prepare(sql).run(...args);
        },
      };
      return stmt;
    },
  };
}

function scheduleRowHitsInterimGuard(row, queue) {
  const terms = excludedSourceTerms(queue);
  for (const term of terms) {
    if (
      haystackHitsExcludedTerm(row?.content_title ?? '', term) ||
      haystackHitsExcludedTerm(row?.content_source_id ?? '', term)
    ) {
      return term;
    }
  }
  return null;
}

function resolveStoryAsset(db, slug, title) {
  if (!tableExists(db, 'content_inventory') && !tableExists(db, 'content_items')) return null;

  let inventory = null;
  if (tableExists(db, 'content_inventory')) {
    inventory =
      (slug && safeGet(db, 'SELECT id, title, tag FROM content_inventory WHERE tag = ? LIMIT 1', [slug])) ||
      (title && safeGet(db, 'SELECT id, title, tag FROM content_inventory WHERE title = ? LIMIT 1', [title])) ||
      null;
  }

  if (inventory && tableExists(db, 'content_items')) {
    const linked = safeGet(
      db,
      `SELECT id FROM content_items
        WHERE content_inventory_id = ?
        ORDER BY id
        LIMIT 1`,
      [inventory.id],
    );
    if (linked?.id != null) {
      return { assetKind: 'content_item', assetId: Number(linked.id), storyId: Number(inventory.id) };
    }
    return { assetKind: 'story', assetId: Number(inventory.id), storyId: Number(inventory.id) };
  }

  if (tableExists(db, 'content_items')) {
    const item =
      (slug && safeGet(db, 'SELECT id FROM content_items WHERE candidate_id = ? LIMIT 1', [slug])) ||
      (title && safeGet(db, 'SELECT id FROM content_items WHERE title = ? LIMIT 1', [title])) ||
      null;
    if (item?.id != null) return { assetKind: 'content_item', assetId: Number(item.id), storyId: null };
  }

  return null;
}

/**
 * Assets cited by one queue post or schedule row. Rows with neither a content
 * item nor a photo are omitted.
 */
export function citedAssets(row, db) {
  const assets = [];
  const photoId = asPositiveInt(row?.photo_id);
  if (photoId) assets.push({ assetKind: 'photo', assetId: photoId });

  const contentItemId = asPositiveInt(row?.content_item_id);
  if (contentItemId) assets.push({ assetKind: 'content_item', assetId: contentItemId });

  const source = typeof row?.content_source_id === 'string' ? row.content_source_id.trim() : '';
  const photoMatch = PHOTO_SOURCE.exec(source);
  if (photoMatch) assets.push({ assetKind: 'photo', assetId: Number(photoMatch[1]) });

  const storyMatch = STORY_SOURCE.exec(source);
  if (storyMatch) {
    const resolved = resolveStoryAsset(db, storyMatch[1], row?.content_title);
    if (resolved) assets.push(resolved);
    else assets.push({ assetKind: 'story', assetId: null, unresolved: source });
  }

  const seen = new Set();
  return assets.filter((asset) => {
    const key = `${asset.assetKind}:${asset.assetId ?? asset.unresolved ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function collectSocialRows({ queue, schedule } = {}) {
  const rows = [];
  for (const post of queue?.posts ?? []) {
    if (post?.status === 'skipped') continue;
    rows.push({
      source: 'queue',
      id: post?.id ?? null,
      status: post?.status ?? null,
      row: post,
    });
  }
  for (const [index, draft] of (schedule?.rows ?? []).entries()) {
    rows.push({
      source: 'schedule',
      id: draft?.content_source_id || draft?.date || `row[${index}]`,
      status: draft?.status ?? 'draft',
      row: draft,
    });
  }
  return rows;
}

function interimLegacyAnswer(entry, queue) {
  if (entry.source === 'queue') {
    return findExcludedTermInPost(entry.row, queue) ? 'deny' : 'permit';
  }
  return scheduleRowHitsInterimGuard(entry.row, queue) ? 'deny' : 'permit';
}

function decisionRowExists(db, assetKind, assetId) {
  if (!Number.isInteger(assetId) || !tableExists(db, 'content_use_decision')) return false;
  const column = assetKind === 'photo' ? 'photo_id' : 'content_item_id';
  return Boolean(safeGet(db, `SELECT 1 AS ok FROM content_use_decision WHERE ${column} = ? LIMIT 1`, [assetId]));
}

function bump(counts, group) {
  counts[group] = (counts[group] ?? 0) + 1;
}

/**
 * Compare queued and scheduled social rows. Reads content_use_decision and
 * owner tables through the master resolver. Does not write.
 */
export async function buildSocialShadowReport(
  sqlite,
  {
    queue,
    schedule,
    nowIso = new Date().toISOString(),
  } = {},
) {
  const db = d1FromSqlite(sqlite);
  const counts = emptyCounts();
  const comparisons = [];
  const missingDecisionRows = [];
  const unresolved = [];

  for (const entry of collectSocialRows({ queue, schedule })) {
    const assets = citedAssets(entry.row, sqlite);
    if (assets.length === 0) continue;
    const legacy = interimLegacyAnswer(entry, queue);

    for (const asset of assets) {
      if (!Number.isInteger(asset.assetId)) {
        unresolved.push({
          source: entry.source,
          row_id: entry.id,
          content_source_id: asset.unresolved ?? null,
        });
        missingDecisionRows.push({
          source: entry.source,
          row_id: entry.id,
          asset_kind: asset.assetKind,
          asset_id: null,
          reason: 'unresolved_asset',
        });
        continue;
      }

      const master = await resolveMasterAnswer(db, asset.assetKind, asset.assetId, CHANNEL, nowIso);
      const group = classifyComparison(legacy, master.answer);
      const comparison = {
        source: entry.source,
        row_id: entry.id,
        asset_kind: asset.assetKind,
        asset_id: asset.assetId,
        channel: CHANNEL,
        legacy,
        master: master.answer,
        reason: master.reason,
        group,
        disagreement: isDisagreement(legacy, master.answer),
      };
      comparisons.push(comparison);
      bump(counts, group);

      const missing =
        master.reason === 'no_decision_row' || !decisionRowExists(sqlite, asset.assetKind, asset.assetId);
      if (missing) {
        missingDecisionRows.push({
          source: entry.source,
          row_id: entry.id,
          asset_kind: asset.assetKind,
          asset_id: asset.assetId,
          reason: 'no_decision_row',
        });
      }
    }
  }

  return {
    mode: 'read-only',
    sends: false,
    queue_changed: false,
    channel: CHANNEL,
    now: nowIso,
    counts,
    compared: comparisons.length,
    comparisons,
    disagreements: comparisons.filter((row) => row.disagreement),
    missing_decision_rows: missingDecisionRows,
    unresolved,
  };
}

/**
 * Log disagreements through shadowCompare. Writes only when the existing
 * shadow switch is on. Never throws.
 */
export async function logShadowDisagreements(sqlite, report, env) {
  if (!isUseDecisionShadowEnabled(env)) return { wrote: false, logged: 0 };
  const db = d1FromSqlite(sqlite);
  let logged = 0;
  for (const row of report.comparisons) {
    if (!row.disagreement) continue;
    await shadowCompare({
      db,
      env,
      surface: SURFACE,
      assetKind: row.asset_kind,
      assetId: row.asset_id,
      channel: CHANNEL,
      legacyAnswer: row.legacy,
      now: report.now,
    });
    logged += 1;
  }
  return { wrote: logged > 0, logged };
}

function parseArgs(argv) {
  const args = {
    db: null,
    loadSql: null,
    queue: DEFAULT_QUEUE,
    schedule: DEFAULT_SCHEDULE_DRAFT,
    now: null,
    apply: false,
    target: 'local',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--db') args.db = argv[++i];
    else if (a === '--load-sql') args.loadSql = argv[++i];
    else if (a === '--queue') args.queue = argv[++i];
    else if (a === '--schedule') args.schedule = argv[++i];
    else if (a === '--now') args.now = argv[++i];
    else if (a === '--target') args.target = argv[++i];
    else if (a === '--apply' || a === '--write' || a === '--post') args.apply = true;
  }
  return args;
}

export function stripTriggers(sql) {
  return sql.replace(/CREATE\s+TRIGGER\b[\s\S]*?\bEND\s*;/gi, '');
}

export async function runCli(argv = process.argv.slice(2), io = console, env = process.env) {
  const args = parseArgs(argv);
  if (args.apply) {
    io.error('Social shadow check is read-only. Posting, queue writes, and --apply are refused.');
    return 2;
  }
  if (args.target === 'production' || args.target === 'prod') {
    io.error('Production runs need Product Authority Go. This script does not open Production.');
    return 2;
  }
  if (!args.db && !args.loadSql) {
    io.error('Pass --db <sqlite path> or --load-sql <d1 export>. Remote D1 is not opened by this script.');
    return 2;
  }

  const queueBefore = fileFingerprint(args.queue);
  const scheduleBefore = fileFingerprint(args.schedule);
  const queue = JSON.parse(readFileSync(args.queue, 'utf8'));
  let schedule = { rows: [] };
  try {
    schedule = JSON.parse(readFileSync(args.schedule, 'utf8'));
  } catch {
    schedule = { rows: [] };
  }

  const sqlite = new DatabaseSync(args.db ?? ':memory:');
  if (args.loadSql) {
    sqlite.exec('PRAGMA foreign_keys = OFF');
    const dump = stripTriggers(readFileSync(args.loadSql, 'utf8')).replace(
      /PRAGMA\s+foreign_keys\s*=\s*ON\s*;?/gi,
      'PRAGMA foreign_keys=OFF;',
    );
    sqlite.exec(dump);
  }

  const report = await buildSocialShadowReport(sqlite, {
    queue,
    schedule,
    nowIso: args.now ?? new Date().toISOString(),
  });
  const logResult = await logShadowDisagreements(sqlite, report, env);

  const queueAfter = fileFingerprint(args.queue);
  const scheduleAfter = fileFingerprint(args.schedule);
  if (queueBefore !== queueAfter || scheduleBefore !== scheduleAfter) {
    io.error('Social shadow check changed a queue file. Read-only invariant failed.');
    sqlite.close();
    return 2;
  }

  io.log(
    JSON.stringify(
      {
        ...report,
        shadow_log_write: logResult.wrote,
        shadow_enabled: isUseDecisionShadowEnabled(env),
      },
      null,
      2,
    ),
  );
  sqlite.close();
  return 0;
}

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirect) {
  runCli().then((code) => {
    process.exitCode = code;
  });
}
