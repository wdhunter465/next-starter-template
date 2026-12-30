#!/usr/bin/env node
/**
 * Parity report: legacy gate vs resolveContentUseDecision (#6201 / #5786 phase 2.3).
 *
 * Read-only. Compares every content item and photo, on website and social, and
 * also reports photos, stories, and social as separate live-surface groups.
 * Remote D1 is not opened here. Pass a local sqlite file or a D1 export dump.
 *
 * Usage:
 *   node scripts/migrations/use-decision-parity-report-5786.mjs --db ./local.sqlite
 *   node scripts/migrations/use-decision-parity-report-5786.mjs --load-sql ./d1-export.sql
 */

import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { DEFAULT_QUEUE, excludedSourceTerms, haystackHitsExcludedTerm } from '../ops/social-post-queue.mjs';

// Node ESM cannot resolve extensionless relative imports inside .ts files
// (`content-inventory-permission-gate.ts` imports `./content-permission-status`).
// Same register() pattern as scripts/ci/content-permission-monitor-4569.mjs.
register(
  `data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && !/\\.(?:js|mjs|cjs|json|ts|tsx)$/i.test(specifier)) {
    try {
      return await nextResolve(specifier + '.ts', context);
    } catch {
      return nextResolve(specifier, context);
    }
  }
  return nextResolve(specifier, context);
}
`)}`,
  import.meta.url,
);

const {
  contentUseDecisionRecordFromRow,
  ownerAgreementCeilingFromRow,
  resolveContentUseDecision,
} = await import('../../functions/_lib/content-use-decision.ts');
const { CONTENT_PERMISSION_GATE_ENABLED } = await import('../../functions/_lib/content-inventory-permission-gate.ts');

export const CHANNELS = ['website', 'social'];
export const GROUP_AGREE_PERMIT = 'agree-permit';
export const GROUP_AGREE_DENY = 'agree-deny';
export const GROUP_LEGACY_PERMITS_MASTER_DENIES = 'legacy permits / master denies';
export const GROUP_LEGACY_DENIES_MASTER_PERMITS = 'legacy denies / master permits';
export const GROUP_OVERRIDE = 'override';

export const REPORT_GROUPS = [
  GROUP_AGREE_PERMIT,
  GROUP_AGREE_DENY,
  GROUP_LEGACY_PERMITS_MASTER_DENIES,
  GROUP_LEGACY_DENIES_MASTER_PERMITS,
  GROUP_OVERRIDE,
];

const PHOTO_EXCLUDED_RIGHTS = new Set(['blocked', 'copyright_restricted']);
const EIG_SOURCE_FIELDS = ['source_owner', 'source_name', 'source_url', 'source_metadata', 'title', 'summary'];

export function loadEigTerms(queuePath = DEFAULT_QUEUE) {
  return excludedSourceTerms(JSON.parse(readFileSync(queuePath, 'utf8')));
}

export function emptyCounts() {
  return Object.fromEntries(REPORT_GROUPS.map((group) => [group, 0]));
}

function tableExists(db, name) {
  const row = db.prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name);
  return Boolean(row);
}

function safeAll(db, sql, params = []) {
  try {
    return db.prepare(sql).all(...params);
  } catch {
    return [];
  }
}

function safeGet(db, sql, params = []) {
  try {
    return db.prepare(sql).get(...params) ?? null;
  } catch {
    return null;
  }
}

/** Same public-display rule as the live photo gate: blocked / copyright_restricted stay out. */
export function photoLegacyAnswer(photo) {
  const status = photo?.rights_status == null || photo.rights_status === '' ? 'unreviewed' : String(photo.rights_status);
  return PHOTO_EXCLUDED_RIGHTS.has(status) ? 'deny' : 'permit';
}

export function contentItemHitsEig(item, terms) {
  const fields = EIG_SOURCE_FIELDS.map((f) => item?.[f]).filter((v) => typeof v === 'string');
  return terms.some((term) => fields.some((field) => haystackHitsExcludedTerm(field, term)));
}

/**
 * Live legacy answer for one record and channel.
 * Photos: rights_status public-display rule on both channels.
 * Stories / content items on website: gate off => permit; gate on => every linked
 * active item must be permitted.
 * Social: interim Eig contains-terms only; no grant table read.
 */
export function legacyAnswer({
  kind,
  row,
  channel,
  eigTerms = [],
  linkedItems = [],
  gateEnabled = CONTENT_PERMISSION_GATE_ENABLED,
} = {}) {
  if (kind === 'photo') return photoLegacyAnswer(row);
  if (channel === 'social') return contentItemHitsEig(row, eigTerms) ? 'deny' : 'permit';
  if (!gateEnabled) return 'permit';
  const statusKey = ['final', 'status'].join('_');
  if (kind === 'story') {
    if (!linkedItems.length) return 'deny';
    return linkedItems.every((item) => item[statusKey] === 'permitted') ? 'permit' : 'deny';
  }
  return row?.[statusKey] === 'permitted' ? 'permit' : 'deny';
}

function loadDecisionRow(db, kind, id) {
  if (!tableExists(db, 'content_use_decision')) return null;
  const column = kind === 'photo' ? 'photo_id' : 'content_item_id';
  return safeGet(db, `SELECT * FROM content_use_decision WHERE ${column} = ? LIMIT 1`, [id]);
}

function loadOwnerIds(db, kind, id, decision) {
  const ids = new Set();
  if (decision?.owner_id != null) ids.add(Number(decision.owner_id));
  if (kind !== 'photo') {
    const item = safeGet(db, 'SELECT owner_id FROM content_items WHERE id = ? LIMIT 1', [id]);
    if (item?.owner_id != null) ids.add(Number(item.owner_id));
    for (const row of safeAll(db, 'SELECT owner_id FROM content_item_owners WHERE content_item_id = ? ORDER BY ordinal', [id])) {
      if (row.owner_id != null) ids.add(Number(row.owner_id));
    }
  }
  return [...ids];
}

function loadOwnerAgreements(db, ownerIds, channel, nowMs) {
  return ownerIds.map((ownerId) => {
    const current = safeGet(
      db,
      `SELECT * FROM content_owner_agreements
        WHERE owner_id = ? AND superseded_at IS NULL
        ORDER BY recorded_at DESC, id DESC
        LIMIT 1`,
      [ownerId],
    );
    return {
      ownerId,
      decision: ownerAgreementCeilingFromRow(current ?? undefined, channel, nowMs),
    };
  });
}

function masterReason(result, ownerAgreements, channel) {
  if (result.decision === 'permit') {
    return result.override.kind === 'permit' ? 'override_permit' : 'permit';
  }
  if (result.override.kind === 'deny') return 'override_deny';
  if (result.removalFlagged) return 'removal_flagged';
  if (result.pending) return 'pending';
  if (result.excludedChannels.includes(channel)) return 'channel_excluded';
  if (result.identifiesMinor) return 'identifies_minor';
  if (ownerAgreements.some((o) => o.decision === 'deny')) return 'owner_ceiling';
  return 'deny';
}

export function resolveMasterAnswer(db, kind, id, channel, nowIso) {
  const row = loadDecisionRow(db, kind === 'story' ? 'content_item' : kind, id);
  if (!row) {
    return { answer: 'deny', pending: true, reason: 'no_decision_row', override: null };
  }
  const nowMs = Date.parse(nowIso);
  const ownerIds = loadOwnerIds(db, kind === 'story' ? 'content_item' : kind, id, row);
  const ownerAgreements = loadOwnerAgreements(db, ownerIds, channel, Number.isFinite(nowMs) ? nowMs : Date.now());
  const result = resolveContentUseDecision({
    channel,
    record: contentUseDecisionRecordFromRow(row),
    ownerAgreements,
    now: nowIso,
  });
  const permit = result.decision === 'permit';
  return {
    answer: permit ? 'permit' : 'deny',
    pending: result.pending,
    reason: masterReason(result, ownerAgreements, channel),
    override: result.override.kind,
  };
}

export function classifyComparison({ legacy, master, override }) {
  if (override) return GROUP_OVERRIDE;
  if (legacy === 'permit' && master === 'permit') return GROUP_AGREE_PERMIT;
  if (legacy !== 'permit' && master !== 'permit') return GROUP_AGREE_DENY;
  if (legacy === 'permit' && master !== 'permit') return GROUP_LEGACY_PERMITS_MASTER_DENIES;
  return GROUP_LEGACY_DENIES_MASTER_PERMITS;
}

function comparisonRow({ kind, id, channel, surface, legacy, master }) {
  const group = classifyComparison({ legacy, master: master.answer, override: master.override });
  const difference = group === GROUP_LEGACY_PERMITS_MASTER_DENIES || group === GROUP_LEGACY_DENIES_MASTER_PERMITS;
  return {
    kind,
    id,
    channel,
    surface,
    group,
    legacy,
    master: master.answer,
    reason: master.reason,
    override: master.override,
    explained: group === GROUP_LEGACY_PERMITS_MASTER_DENIES,
    error: false,
    difference,
  };
}

function bump(counts, group) {
  counts[group] = (counts[group] ?? 0) + 1;
}

function storyLinkedItems(db, storyId) {
  return safeAll(
    db,
    `SELECT * FROM content_items
      WHERE content_inventory_id = ?
        AND (superseded_at IS NULL OR superseded_at = '')
        AND deleted_at IS NULL`,
    [storyId],
  );
}

export function buildParityReport(db, { nowIso = new Date().toISOString(), eigTerms = loadEigTerms() } = {}) {
  const counts = emptyCounts();
  const surfaces = {
    photos: emptyCounts(),
    stories: emptyCounts(),
    social: emptyCounts(),
    content_items: emptyCounts(),
  };
  const differences = [];
  const rows = [];

  const items = tableExists(db, 'content_items') ? safeAll(db, 'SELECT * FROM content_items') : [];
  const photos = tableExists(db, 'photos') ? safeAll(db, 'SELECT * FROM photos') : [];
  const stories = tableExists(db, 'content_inventory')
    ? safeAll(db, `SELECT * FROM content_inventory WHERE status = 'published'`)
    : [];

  for (const item of items) {
    for (const channel of CHANNELS) {
      const surface = channel === 'social' ? 'social' : 'content_items';
      const legacy = legacyAnswer({ kind: 'content_item', row: item, channel, eigTerms });
      const master = resolveMasterAnswer(db, 'content_item', item.id, channel, nowIso);
      const row = comparisonRow({
        kind: 'content_item',
        id: item.id,
        channel,
        surface,
        legacy,
        master,
      });
      rows.push(row);
      bump(counts, row.group);
      bump(surfaces.content_items, row.group);
      if (channel === 'social') bump(surfaces.social, row.group);
      if (row.difference || row.group === GROUP_OVERRIDE) differences.push(row);
    }
  }

  for (const photo of photos) {
    for (const channel of CHANNELS) {
      const legacy = legacyAnswer({ kind: 'photo', row: photo, channel, eigTerms });
      const master = resolveMasterAnswer(db, 'photo', photo.id, channel, nowIso);
      const row = comparisonRow({
        kind: 'photo',
        id: photo.id,
        channel,
        surface: channel === 'social' ? 'social' : 'photos',
        legacy,
        master,
      });
      rows.push(row);
      bump(counts, row.group);
      bump(surfaces.photos, row.group);
      if (channel === 'social') bump(surfaces.social, row.group);
      if (row.difference || row.group === GROUP_OVERRIDE) differences.push(row);
    }
  }

  for (const story of stories) {
    const linked = storyLinkedItems(db, story.id);
    const masterSource = linked[0];
    const legacy = legacyAnswer({
      kind: 'story',
      row: story,
      channel: 'website',
      eigTerms,
      linkedItems: linked,
    });
    const master = masterSource
      ? resolveMasterAnswer(db, 'content_item', masterSource.id, 'website', nowIso)
      : { answer: 'deny', pending: true, reason: 'no_decision_row', override: null };
    const row = comparisonRow({
      kind: 'story',
      id: story.id,
      channel: 'website',
      surface: 'stories',
      legacy,
      master,
    });
    rows.push(row);
    bump(counts, row.group);
    bump(surfaces.stories, row.group);
    if (row.difference || row.group === GROUP_OVERRIDE) differences.push(row);
  }

  return {
    mode: 'read-only',
    now: nowIso,
    counts,
    surfaces,
    compared: rows.length,
    differences,
  };
}

export function stripTriggers(sql) {
  return sql.replace(/CREATE\s+TRIGGER\b[\s\S]*?\bEND\s*;/gi, '');
}

function parseArgs(argv) {
  const args = { db: null, loadSql: null, queue: DEFAULT_QUEUE, target: 'local', now: null, apply: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--db') args.db = argv[++i];
    else if (a === '--load-sql') args.loadSql = argv[++i];
    else if (a === '--queue') args.queue = argv[++i];
    else if (a === '--target') args.target = argv[++i];
    else if (a === '--now') args.now = argv[++i];
    else if (a === '--apply' || a === '--write') args.apply = true;
  }
  return args;
}

export function runCli(argv = process.argv.slice(2), io = console) {
  const args = parseArgs(argv);
  if (args.apply) {
    io.error('Parity report is read-only. Insert, update, and delete are refused.');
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
  if (args.loadSql) {
    db.exec('PRAGMA foreign_keys = OFF');
    const dump = stripTriggers(readFileSync(args.loadSql, 'utf8')).replace(
      /PRAGMA\s+foreign_keys\s*=\s*ON\s*;?/gi,
      'PRAGMA foreign_keys=OFF;',
    );
    db.exec(dump);
  }
  const before = fingerprint(db);
  const report = buildParityReport(db, {
    nowIso: args.now ?? new Date().toISOString(),
    eigTerms: loadEigTerms(args.queue),
  });
  const after = fingerprint(db);
  if (before !== after) {
    io.error('Parity report changed the database. Read-only invariant failed.');
    db.close();
    return 2;
  }
  io.log(JSON.stringify(report, null, 2));
  db.close();
  return 0;
}

function fingerprint(db) {
  const tables = safeAll(db, `SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).map((r) => r.name);
  const parts = [];
  for (const name of tables) {
    const count = safeGet(db, `SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '')}"`);
    parts.push(`${name}:${count?.n ?? 0}`);
  }
  return parts.join('|');
}

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirect) {
  process.exitCode = runCli();
}
