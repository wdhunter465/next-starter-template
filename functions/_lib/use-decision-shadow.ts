/**
 * Content-use-decision shadow (#6205 / #5786 phase 3.1).
 *
 * The legacy system still decides what visitors see. Surfaces call shadowCompare
 * after the response with the legacy answer; the master resolver answers on the side
 * and only disagreements are written to use_decision_shadow_log. Never throws, never
 * changes a response, and reads only content_use_decision and owner tables.
 *
 * Off unless the USE_DECISION_SHADOW runtime setting is "on" (Product Authority Go).
 */

import {
  contentUseDecisionRecordFromRow,
  ownerAgreementCeilingFromRow,
  resolveContentUseDecision,
  type OwnerAgreementInput,
} from './content-use-decision';

export const ASSET_KIND_VALUES = ['content_item', 'photo', 'story'] as const;
export type ShadowAssetKind = (typeof ASSET_KIND_VALUES)[number];

export type ShadowChannel = 'website' | 'social';
export type LegacyAnswer = 'permit' | 'deny';
export type MasterAnswer = 'permit' | 'deny' | 'pending';

interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<unknown>;
}

export interface ShadowD1 {
  prepare(sql: string): D1Statement;
}

export interface ShadowCompareInput {
  db: ShadowD1 | null | undefined;
  /** Runtime settings (Pages env). USE_DECISION_SHADOW must be "on" to run. */
  env?: Record<string, unknown> | null;
  surface: string;
  assetKind: ShadowAssetKind;
  assetId: number;
  channel: ShadowChannel;
  legacyAnswer: LegacyAnswer;
  /** Evaluation instant (ISO). Defaults to now. */
  now?: string | Date;
}

export interface MasterOutcome {
  answer: MasterAnswer;
  reason: string;
}

export function isUseDecisionShadowEnabled(env: Record<string, unknown> | null | undefined): boolean {
  return String(env?.USE_DECISION_SHADOW ?? '').trim().toLowerCase() === 'on';
}

/** A master "pending" counts as deny, so legacy deny + master pending is agreement. */
export function isDisagreement(legacy: LegacyAnswer, master: MasterAnswer): boolean {
  return (legacy === 'permit') !== (master === 'permit');
}

function asTime(value: string | Date | null | undefined): number | null {
  if (value == null || value === '') return null;
  const t = typeof value === 'string' ? Date.parse(value) : value.getTime();
  return Number.isFinite(t) ? t : null;
}

/** Owner ceiling on one channel: only a current, in-window, granted agreement covering the channel permits. */
export function agreementCeiling(
  agreement: Record<string, unknown> | undefined,
  channel: ShadowChannel,
  nowMs: number,
): 'permit' | 'deny' {
  return ownerAgreementCeilingFromRow(agreement, channel, nowMs);
}

async function loadDecisionRow(
  db: ShadowD1,
  assetKind: ShadowAssetKind,
  assetId: number,
): Promise<Record<string, unknown> | null> {
  // Stories are content_items rows; photos key on photo_id.
  const column = assetKind === 'photo' ? 'photo_id' : 'content_item_id';
  return db
    .prepare(`SELECT * FROM content_use_decision WHERE ${column} = ? LIMIT 1`)
    .bind(assetId)
    .first<Record<string, unknown>>();
}

async function loadOwnerIds(
  db: ShadowD1,
  assetKind: ShadowAssetKind,
  assetId: number,
  decision: Record<string, unknown>,
): Promise<number[]> {
  const ids = new Set<number>();
  if (decision.owner_id != null) ids.add(Number(decision.owner_id));
  if (assetKind !== 'photo') {
    const single = await db
      .prepare('SELECT owner_id FROM content_items WHERE id = ? LIMIT 1')
      .bind(assetId)
      .first<{ owner_id: number | null }>();
    if (single?.owner_id != null) ids.add(Number(single.owner_id));
    const multi = await db
      .prepare('SELECT owner_id FROM content_item_owners WHERE content_item_id = ? ORDER BY ordinal')
      .bind(assetId)
      .all<{ owner_id: number }>();
    for (const r of multi.results ?? []) ids.add(Number(r.owner_id));
  }
  return [...ids];
}

async function loadOwnerAgreements(
  db: ShadowD1,
  ownerIds: number[],
  channel: ShadowChannel,
  nowMs: number,
): Promise<OwnerAgreementInput[]> {
  const out: OwnerAgreementInput[] = [];
  for (const ownerId of ownerIds) {
    const current = await db
      .prepare(
        `SELECT *
           FROM content_owner_agreements
          WHERE owner_id = ? AND superseded_at IS NULL
          ORDER BY recorded_at DESC, id DESC
          LIMIT 1`,
      )
      .bind(ownerId)
      .first<Record<string, unknown>>();
    out.push({ ownerId, decision: agreementCeiling(current ?? undefined, channel, nowMs) });
  }
  return out;
}

/** Pure part of the resolver: the master answer from an already-loaded decision row and owner ceilings. */
function answerFromRow(
  row: Record<string, unknown>,
  ownerAgreements: OwnerAgreementInput[],
  channel: ShadowChannel,
  now: string | Date | undefined,
  nowMs: number,
): MasterOutcome {
  const result = resolveContentUseDecision({
    channel,
    record: contentUseDecisionRecordFromRow(row),
    ownerAgreements,
    now: now ?? new Date(nowMs),
  });

  if (result.decision === 'permit') {
    return { answer: 'permit', reason: result.override.kind === 'permit' ? 'override_permit' : 'permit' };
  }
  let reason = 'deny';
  if (result.override.kind === 'deny') reason = 'override_deny';
  else if (result.removalFlagged) reason = 'removal_flagged';
  else if (result.pending) reason = 'pending';
  else if (result.excludedChannels.includes(channel)) reason = 'channel_excluded';
  else if (result.identifiesMinor) reason = 'identifies_minor';
  else if (ownerAgreements.some((o) => o.decision === 'deny')) reason = 'owner_ceiling';
  return { answer: result.pending && !result.override.kind ? 'pending' : 'deny', reason };
}

/** Master answer for one asset and channel. A missing decision row is pending/pending (deny). */
export async function resolveMasterAnswer(
  db: ShadowD1,
  assetKind: ShadowAssetKind,
  assetId: number,
  channel: ShadowChannel,
  now?: string | Date,
): Promise<MasterOutcome> {
  const row = await loadDecisionRow(db, assetKind, assetId);
  if (!row) return { answer: 'pending', reason: 'no_decision_row' };

  const nowMs = asTime(now ?? new Date()) ?? Date.now();
  const ownerIds = await loadOwnerIds(db, assetKind, assetId, row);
  const ownerAgreements = await loadOwnerAgreements(db, ownerIds, channel, nowMs);
  return answerFromRow(row, ownerAgreements, channel, now, nowMs);
}

/** D1 allows 100 bound parameters per statement; stay under it. */
const BATCH_CHUNK = 90;

function chunked<T>(values: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += BATCH_CHUNK) out.push(values.slice(i, i + BATCH_CHUNK));
  return out;
}

/**
 * Master answers for many photos with a handful of queries instead of two per photo (#6208).
 * Same answers as resolveMasterAnswer: a photo with no decision row is pending; the owner ceiling is
 * the newest non-superseded agreement of the decision's owner. D1 queries per call:
 * ceil(ids / 90) + ceil(owners / 90). Photos only (stories use the per-asset resolver).
 */
export async function resolveMasterAnswersForPhotos(
  db: ShadowD1,
  ids: number[],
  channel: ShadowChannel,
  now?: string | Date,
): Promise<Map<number, MasterOutcome>> {
  const out = new Map<number, MasterOutcome>();
  const unique = [...new Set(ids.filter((id) => Number.isInteger(id)))];
  const nowMs = asTime(now ?? new Date()) ?? Date.now();

  const rows = new Map<number, Record<string, unknown>>();
  for (const part of chunked(unique)) {
    const marks = part.map(() => '?').join(', ');
    const res = await db
      .prepare(`SELECT * FROM content_use_decision WHERE photo_id IN (${marks})`)
      .bind(...part)
      .all<Record<string, unknown>>();
    for (const r of res.results ?? []) {
      const pid = Number(r.photo_id);
      if (!rows.has(pid)) rows.set(pid, r); // the per-asset resolver takes the first row too
    }
  }

  const ownerIds = [...new Set([...rows.values()].filter((r) => r.owner_id != null).map((r) => Number(r.owner_id)))];
  const ceilings = new Map<number, 'permit' | 'deny'>();
  for (const part of chunked(ownerIds)) {
    const marks = part.map(() => '?').join(', ');
    const res = await db
      .prepare(
        `SELECT * FROM content_owner_agreements
          WHERE owner_id IN (${marks}) AND superseded_at IS NULL
          ORDER BY recorded_at DESC, id DESC`,
      )
      .bind(...part)
      .all<Record<string, unknown>>();
    const newest = new Map<number, Record<string, unknown>>();
    for (const a of res.results ?? []) {
      const oid = Number(a.owner_id);
      if (!newest.has(oid)) newest.set(oid, a);
    }
    for (const oid of part) ceilings.set(oid, agreementCeiling(newest.get(oid), channel, nowMs));
  }

  for (const id of unique) {
    const row = rows.get(id);
    if (!row) {
      out.set(id, { answer: 'pending', reason: 'no_decision_row' });
      continue;
    }
    const owners: OwnerAgreementInput[] =
      row.owner_id != null ? [{ ownerId: Number(row.owner_id), decision: ceilings.get(Number(row.owner_id)) ?? 'deny' }] : [];
    out.set(id, answerFromRow(row, owners, channel, now, nowMs));
  }
  return out;
}

async function recordDisagreement(
  db: ShadowD1,
  input: ShadowCompareInput,
  master: MasterOutcome,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO use_decision_shadow_log
         (surface, asset_kind, asset_id, channel, legacy_answer, master_answer, master_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (surface, asset_kind, asset_id, channel, legacy_answer, master_answer)
       DO UPDATE SET
         hit_count = hit_count + 1,
         master_reason = excluded.master_reason,
         last_seen = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    )
    .bind(
      input.surface,
      input.assetKind,
      input.assetId,
      input.channel,
      input.legacyAnswer,
      master.answer,
      master.reason,
    )
    .run();
}

/**
 * Compare the legacy answer with the master resolver and log a disagreement.
 * Never throws; returns void. Callers run it after the response (e.g. waitUntil).
 */
export async function shadowCompare(input: ShadowCompareInput): Promise<void> {
  try {
    if (!isUseDecisionShadowEnabled(input.env)) return;
    if (!input.db) return;
    if (!ASSET_KIND_VALUES.includes(input.assetKind)) return;
    if (input.channel !== 'website' && input.channel !== 'social') return;
    if (input.legacyAnswer !== 'permit' && input.legacyAnswer !== 'deny') return;
    if (!Number.isInteger(input.assetId)) return;

    const master = await resolveMasterAnswer(
      input.db,
      input.assetKind,
      input.assetId,
      input.channel,
      input.now,
    );
    if (!isDisagreement(input.legacyAnswer, master.answer)) return;
    await recordDisagreement(input.db, input, master);
  } catch {
    // Shadow failures never reach the caller.
  }
}

/**
 * Cutover (#6356, #5786 phase 5). Off unless USE_DECISION_LIVE is "on" (one reversible runtime switch).
 * When on, a surface answers deny if the legacy rule OR the master resolver denies (strictest wins).
 * A master "pending" is deny. A resolver failure is deny too: a rights gate fails closed.
 */
export function isUseDecisionLive(env: Record<string, unknown> | null | undefined): boolean {
  return String(env?.USE_DECISION_LIVE ?? '').trim().toLowerCase() === 'on';
}

/** The ids the master also permits. With the flag off, every id passes and nothing is read. */
export async function masterPermittedIds(input: {
  db: ShadowD1 | null | undefined;
  env?: Record<string, unknown> | null;
  assetKind: ShadowAssetKind;
  ids: number[];
  channel: ShadowChannel;
  now?: string | Date;
}): Promise<Set<number>> {
  if (!isUseDecisionLive(input.env)) return new Set(input.ids);
  const permitted = new Set<number>();
  if (!input.db) return permitted;
  if (input.assetKind === 'photo') {
    try {
      const answers = await resolveMasterAnswersForPhotos(input.db, input.ids, input.channel, input.now);
      for (const [id, master] of answers) if (master.answer === 'permit') permitted.add(id);
    } catch {
      /* fail closed: nothing is permitted */
      permitted.clear();
    }
    return permitted;
  }
  for (const id of input.ids) {
    try {
      const master = await resolveMasterAnswer(input.db, input.assetKind, id, input.channel, input.now);
      if (master.answer === 'permit') permitted.add(id);
    } catch {
      /* fail closed */
    }
  }
  return permitted;
}
