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
