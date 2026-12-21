#!/usr/bin/env node
/**
 * Backfill existing inventory into content_use_decision (#6199 / #5786 phase 2.1).
 *
 * Dry run is the default. --apply writes only through a local sqlite handle or
 * printed SQL. Production D1 is refused. Existing decision rows are never overwritten.
 *
 * Usage:
 *   node scripts/migrations/use-decision-backfill-5786.mjs --dry-run
 *   node scripts/migrations/use-decision-backfill-5786.mjs --apply --db ./local.sqlite
 *   node scripts/migrations/use-decision-backfill-5786.mjs --print-sql
 *   node scripts/migrations/use-decision-backfill-5786.mjs --load-sql ./d1-export.sql --sql-out ./plan.sql
 *
 * Remote Development and Production run through .github/workflows/ops-use-decision-backfill-6248.yml (#6248).
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { contentUseDecisionBackfillInsertSql } from '../../functions/_lib/content-use-decision.ts';
import { DEFAULT_QUEUE, excludedSourceTerms, haystackHitsExcludedTerm } from '../ops/social-post-queue.mjs';

export const BACKFILL_NOTE_PREFIX = 'backfill #6199 (D2):';

export const EIG_SOURCE_FIELDS = ['source_owner', 'source_name', 'source_url', 'source_metadata'];

export function loadEigTerms(queuePath = DEFAULT_QUEUE) {
  return excludedSourceTerms(JSON.parse(readFileSync(queuePath, 'utf8')));
}

/** Eig source match with the #5865 contains-terms, case-insensitive (#6248). */
export function isEigSource(item, terms) {
  const fields = EIG_SOURCE_FIELDS.map((f) => item?.[f]).filter((v) => typeof v === 'string');
  return terms.some((term) => fields.some((field) => haystackHitsExcludedTerm(field, term)));
}

function inWindow(from, until, nowIso) {
  if (from && nowIso < from) return false;
  if (until && nowIso > until) return false;
  return true;
}

function grantMatchesContent(grant, item) {
  if (!grant || grant.revoked_at) return false;
  if (grant.scope_type === 'all') return true;
  if (grant.scope_type === 'source_domain') return grant.scope_value === item.source_domain;
  if (grant.scope_type === 'source_owner') return grant.scope_value === item.source_owner;
  if (grant.scope_type === 'content_type') return grant.scope_value === item.content_type;
  if (grant.scope_type === 'content_item') return String(grant.scope_value) === String(item.id);
  return false;
}

function loadGrants(db) {
  try {
    return db.prepare('SELECT * FROM permission_grants').all();
  } catch {
    return [];
  }
}

function loadEvidence(db, contentItemId) {
  try {
    return db
      .prepare(
        `SELECT usage_decision, has_conditions
           FROM rights_evidence
          WHERE content_item_id = ?`,
      )
      .all(contentItemId);
  } catch {
    return [];
  }
}

export function classifyContentItem(
  item,
  { grants = [], evidence = [], nowIso = new Date().toISOString(), eigTerms = loadEigTerms() } = {},
) {
  if (item.privacy_flag === 'minors') {
    return denied('minors', { identifiesMinor: 1 });
  }
  if (
    evidence.some((row) => row.usage_decision === 'deny' || Number(row.has_conditions) === 1) ||
    item.rights_status === 'copyright_restricted' ||
    item.rights_status === 'blocked' ||
    item.outcome_basis === 'email_denial' ||
    item.outcome_basis === 'fee_required' ||
    ['not_permitted'].includes(item.cmg_permission) ||
    ['not_permitted'].includes(item.mlb_permission) ||
    ['not_permitted'].includes(item.yankees_permission) ||
    ['not_permitted'].includes(item.privacy_status) ||
    item.curator_decision === 'disapproved'
  ) {
    return denied('recorded_denial');
  }
  const matching = grants.filter((g) => grantMatchesContent(g, item) && inWindow(g.effective_from, g.effective_until, nowIso));
  if (matching.some((g) => g.status === 'denied')) {
    return denied('grant_denial');
  }
  if (
    (item.lifecycle_state && item.lifecycle_state !== 'active') ||
    item.deleted_at ||
    item.curator_decision === 'delete'
  ) {
    return denied('removal', {
      removalFlaggedAt: nowIso,
      removalReason: item.lifecycle_state && item.lifecycle_state !== 'active'
        ? `lifecycle_state=${item.lifecycle_state}`
        : item.deleted_at
          ? 'deleted_at'
          : 'curator_decision=delete',
    });
  }
  if (isEigSource(item, eigTerms) || matching.some((g) => g.party === 'eig' && g.status === 'approved')) {
    return {
      group: 'website-only',
      reason: 'eig_website_only',
      written_permission: 'pending',
      interim_status: 'granted',
      approved_use: 'Website Only',
      identifies_minor: 0,
      no_permission_needed: 0,
      removal_flagged_at: null,
      removal_reason: null,
    };
  }
  if (item.rights_status === 'lgfc_owned_confirmed') {
    return {
      group: 'granted/granted',
      reason: 'lgfc_owned',
      written_permission: 'granted',
      interim_status: 'granted',
      approved_use: 'ALL',
      identifies_minor: 0,
      no_permission_needed: 1,
      removal_flagged_at: null,
      removal_reason: null,
    };
  }
  return {
    group: 'permit',
    reason: 'pending_granted',
    written_permission: 'pending',
    interim_status: 'granted',
    approved_use: 'ALL',
    identifies_minor: 0,
    no_permission_needed: 0,
    removal_flagged_at: null,
    removal_reason: null,
  };
}

export function classifyPhoto(photo, nowIso = new Date().toISOString()) {
  if (Number(photo.rights_hold) === 1) {
    return denied('rights_hold');
  }
  const ownedReason = String(photo.rights_hold_reason || '');
  if (
    photo.rights_status === 'lgfc_owned_confirmed' ||
    photo.reviewed_by === 'b2_audit_cleared_lgfc_owned_2026_08_17' ||
    ownedReason.includes('lgfc_owned')
  ) {
    return {
      group: 'granted/granted',
      reason: 'lgfc_owned',
      written_permission: 'granted',
      interim_status: 'granted',
      approved_use: 'ALL',
      identifies_minor: 0,
      no_permission_needed: 1,
      removal_flagged_at: null,
      removal_reason: null,
    };
  }
  return {
    group: 'permit',
    reason: 'pending_granted',
    written_permission: 'pending',
    interim_status: 'granted',
    approved_use: 'ALL',
    identifies_minor: 0,
    no_permission_needed: 0,
    removal_flagged_at: null,
    removal_reason: null,
  };
}

function denied(reason, extra = {}) {
  return {
    group: 'denied',
    reason,
    written_permission: 'denied',
    interim_status: 'denied',
    approved_use: 'ALL',
    identifies_minor: extra.identifiesMinor ? 1 : 0,
    no_permission_needed: 0,
    removal_flagged_at: extra.removalFlaggedAt ?? null,
    removal_reason: extra.removalReason ?? null,
  };
}

function existingDecision(db, kind, id) {
  const column = kind === 'photo' ? 'photo_id' : 'content_item_id';
  return db.prepare(`SELECT id FROM content_use_decision WHERE ${column} = ? LIMIT 1`).get(id);
}

function insertSql(kind, id, decision) {
  return contentUseDecisionBackfillInsertSql({
    kind,
    id,
    writtenPermission: decision.written_permission,
    interimStatus: decision.interim_status,
    approvedUse: decision.approved_use,
    identifiesMinor: decision.identifies_minor,
    noPermissionNeeded: decision.no_permission_needed,
    removalFlaggedAt: decision.removal_flagged_at,
    removalReason: decision.removal_reason,
    notes: `${BACKFILL_NOTE_PREFIX} ${decision.reason}`,
  });
}

const DENIED_REASONS = ['minors', 'recorded_denial', 'grant_denial', 'removal', 'rights_hold'];

function emptyDeniedByReason() {
  return Object.fromEntries(DENIED_REASONS.map((reason) => [reason, 0]));
}

export function planBackfill(db, nowIso = new Date().toISOString(), { eigTerms = loadEigTerms() } = {}) {
  const grants = loadGrants(db);
  const items = db.prepare('SELECT * FROM content_items').all();
  const photos = db.prepare('SELECT * FROM photos').all();
  const planned = [];
  const counts = {
    permit: 0,
    denied: 0,
    'website-only': 0,
    'granted/granted': 0,
    skipped_existing: 0,
  };
  const denied_by_reason = emptyDeniedByReason();
  let eig_matches = 0;
  let lgfc_owned_confirmed = 0;

  for (const item of items) {
    if (item.rights_status === 'lgfc_owned_confirmed') lgfc_owned_confirmed += 1;
    if (existingDecision(db, 'content_item', item.id)) {
      counts.skipped_existing += 1;
      continue;
    }
    const decision = classifyContentItem(item, {
      grants,
      evidence: loadEvidence(db, item.id),
      nowIso,
      eigTerms,
    });
    counts[decision.group] += 1;
    if (decision.group === 'denied') {
      denied_by_reason[decision.reason] = (denied_by_reason[decision.reason] ?? 0) + 1;
    }
    if (isEigSource(item, eigTerms)) eig_matches += 1;
    planned.push({ kind: 'content_item', id: item.id, decision, sql: insertSql('content_item', item.id, decision) });
  }

  for (const photo of photos) {
    if (photo.rights_status === 'lgfc_owned_confirmed') lgfc_owned_confirmed += 1;
    if (existingDecision(db, 'photo', photo.id)) {
      counts.skipped_existing += 1;
      continue;
    }
    const decision = classifyPhoto(photo, nowIso);
    counts[decision.group] += 1;
    if (decision.group === 'denied') {
      denied_by_reason[decision.reason] = (denied_by_reason[decision.reason] ?? 0) + 1;
    }
    planned.push({ kind: 'photo', id: photo.id, decision, sql: insertSql('photo', photo.id, decision) });
  }

  return { planned, counts, denied_by_reason, eig_matches, lgfc_owned_confirmed };
}

export function applyPlan(db, planned) {
  let inserted = 0;
  for (const row of planned) {
    const before = existingDecision(db, row.kind, row.id);
    if (before) continue;
    db.exec(row.sql);
    if (existingDecision(db, row.kind, row.id)) inserted += 1;
  }
  return inserted;
}

function parseArgs(argv) {
  const args = {
    dryRun: true, apply: false, printSql: false, db: null, loadSql: null, sqlOut: null, queue: DEFAULT_QUEUE, target: 'local',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--apply') {
      args.apply = true;
      args.dryRun = false;
    } else if (a === '--print-sql') args.printSql = true;
    else if (a === '--db') args.db = argv[++i];
    else if (a === '--load-sql') args.loadSql = argv[++i];
    else if (a === '--sql-out') args.sqlOut = argv[++i];
    else if (a === '--queue') args.queue = argv[++i];
    else if (a === '--target') args.target = argv[++i];
  }
  return args;
}

/**
 * Drops CREATE TRIGGER statements from an export dump. The 0119 insert triggers
 * would otherwise add pending/pending rows while the dump loads, and every item
 * would plan as skipped_existing. Planning only reads, so no trigger is needed.
 */
export function stripTriggers(sql) {
  return sql.replace(/CREATE\s+TRIGGER\b[\s\S]*?\bEND\s*;/gi, '');
}

/**
 * --load-sql builds an in-memory database from a `wrangler d1 export` dump, so the
 * #6248 workflow can plan against Development or Production without this script
 * opening remote D1. --apply is refused there: the workflow applies --sql-out itself.
 */
export function runCli(argv = process.argv.slice(2), io = console) {
  const args = parseArgs(argv);
  if (args.target === 'production' || args.target === 'prod') {
    io.error('Production apply is refused. Use the #5752 route after Product Authority Go.');
    return 2;
  }
  if (!args.db && !args.loadSql) {
    io.error('Pass --db <sqlite path> or --load-sql <d1 export>. Remote D1 is not opened by this script.');
    return 2;
  }
  if (args.loadSql && args.apply) {
    io.error('--apply writes only to a local --db. With --load-sql, write --sql-out and apply that file.');
    return 2;
  }
  const db = new DatabaseSync(args.db ?? ':memory:');
  if (args.loadSql) {
    // The #6248 export includes content_items, whose content_inventory_id
    // references content_inventory. That parent table is not exported, so a
    // dump loaded with foreign keys on fails with "no such table".
    db.exec('PRAGMA foreign_keys = OFF');
    const dump = stripTriggers(readFileSync(args.loadSql, 'utf8')).replace(
      /PRAGMA\s+foreign_keys\s*=\s*ON\s*;?/gi,
      'PRAGMA foreign_keys=OFF;',
    );
    db.exec(dump);
  }
  const { planned, counts, denied_by_reason, eig_matches, lgfc_owned_confirmed } = planBackfill(
    db,
    new Date().toISOString(),
    { eigTerms: loadEigTerms(args.queue) },
  );
  io.log(
    JSON.stringify(
      {
        mode: args.apply ? 'apply' : 'dry-run',
        counts,
        planned: planned.length,
        denied_by_reason,
        eig_matches,
        lgfc_owned_confirmed,
      },
      null,
      2,
    ),
  );
  if (args.printSql) {
    for (const row of planned) io.log(row.sql);
  }
  if (args.sqlOut) {
    writeFileSync(args.sqlOut, planned.map((row) => row.sql).join('\n') + (planned.length ? '\n' : ''));
  }
  if (args.apply) {
    const inserted = applyPlan(db, planned);
    io.log(JSON.stringify({ inserted }, null, 2));
  }
  db.close();
  return 0;
}

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirect) {
  process.exitCode = runCli();
}
