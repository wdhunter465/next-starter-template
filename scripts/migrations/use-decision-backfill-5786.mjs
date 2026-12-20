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
 */

import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

export const BACKFILL_NOTE_PREFIX = 'backfill #6199 (D2):';

function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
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

export function classifyContentItem(item, { grants = [], evidence = [], nowIso = new Date().toISOString() } = {}) {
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
  if (item.source_owner === 'Jonathan Eig' || matching.some((g) => g.party === 'eig' && g.status === 'approved')) {
    return {
      group: 'website-only',
      reason: 'eig_website_only',
      written_permission: 'pending',
      interim_status: 'granted',
      approved_use: 'Website Only',
      permitted_website: 1,
      permitted_social: 0,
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
      permitted_website: 1,
      permitted_social: 1,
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
    permitted_website: 1,
    permitted_social: 1,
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
      permitted_website: 1,
      permitted_social: 1,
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
    permitted_website: 1,
    permitted_social: 1,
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
    permitted_website: 1,
    permitted_social: 1,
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
  const itemCol = kind === 'photo' ? 'photo_id' : 'content_item_id';
  const otherCol = kind === 'photo' ? 'content_item_id' : 'photo_id';
  const notes = `${BACKFILL_NOTE_PREFIX} ${decision.reason}`;
  return `INSERT INTO content_use_decision (
    ${itemCol}, ${otherCol}, written_permission, interim_status, approved_use,
    permitted_website, permitted_social, identifies_minor, no_permission_needed,
    removal_flagged_at, removal_reason, notes
  )
  SELECT ${sqlLiteral(id)}, NULL, ${sqlLiteral(decision.written_permission)}, ${sqlLiteral(decision.interim_status)},
         ${sqlLiteral(decision.approved_use)}, ${decision.permitted_website}, ${decision.permitted_social},
         ${decision.identifies_minor}, ${decision.no_permission_needed},
         ${sqlLiteral(decision.removal_flagged_at)}, ${sqlLiteral(decision.removal_reason)}, ${sqlLiteral(notes)}
  WHERE NOT EXISTS (SELECT 1 FROM content_use_decision WHERE ${itemCol} = ${sqlLiteral(id)});`;
}

export function planBackfill(db, nowIso = new Date().toISOString()) {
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

  for (const item of items) {
    if (existingDecision(db, 'content_item', item.id)) {
      counts.skipped_existing += 1;
      continue;
    }
    const decision = classifyContentItem(item, {
      grants,
      evidence: loadEvidence(db, item.id),
      nowIso,
    });
    counts[decision.group] += 1;
    planned.push({ kind: 'content_item', id: item.id, decision, sql: insertSql('content_item', item.id, decision) });
  }

  for (const photo of photos) {
    if (existingDecision(db, 'photo', photo.id)) {
      counts.skipped_existing += 1;
      continue;
    }
    const decision = classifyPhoto(photo, nowIso);
    counts[decision.group] += 1;
    planned.push({ kind: 'photo', id: photo.id, decision, sql: insertSql('photo', photo.id, decision) });
  }

  return { planned, counts };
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
  const args = { dryRun: true, apply: false, printSql: false, db: null, target: 'local' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--apply') {
      args.apply = true;
      args.dryRun = false;
    } else if (a === '--print-sql') args.printSql = true;
    else if (a === '--db') args.db = argv[++i];
    else if (a === '--target') args.target = argv[++i];
  }
  return args;
}

export function runCli(argv = process.argv.slice(2), io = console) {
  const args = parseArgs(argv);
  if (args.target === 'production' || args.target === 'prod') {
    io.error('Production apply is refused. Use the #5752 route after Product Authority Go.');
    return 2;
  }
  if (!args.db) {
    io.error('Pass --db <sqlite path> for a local dry run or apply. Remote D1 is not opened by this script.');
    return 2;
  }
  const db = new DatabaseSync(args.db);
  const { planned, counts } = planBackfill(db);
  io.log(JSON.stringify({ mode: args.apply ? 'apply' : 'dry-run', counts, planned: planned.length }, null, 2));
  if (args.printSql) {
    for (const row of planned) io.log(row.sql);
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
