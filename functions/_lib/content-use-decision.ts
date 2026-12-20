/**
 * Master content-use decision (#6043 / #6044 / #5786 phase 1.2).
 *
 * Pure resolver over an already-loaded master record (+ optional owner agreements).
 * Built dark: no product callers yet. Do not import existing gate/status modules.
 *
 * Policy mapping: docs/reference/website/lou-gehrig-content-record-d1-design.md
 * ("Master permit/deny authority", nine-row table). Plan: #6042.
 */

export const STATUS_VALUES = ['granted', 'pending', 'denied'] as const;
export type PermissionStatus = (typeof STATUS_VALUES)[number];

export const APPROVED_USE_VALUES = ['ALL', 'Website Only', 'Social Only'] as const;
export type ApprovedUse = (typeof APPROVED_USE_VALUES)[number];

export const CHANNEL_VALUES = ['website', 'social'] as const;
export type UseChannel = (typeof CHANNEL_VALUES)[number] | string;

export const DECISION_VALUES = ['permit', 'deny', 'pending'] as const;
export type UseDecision = (typeof DECISION_VALUES)[number];

export const OVERRIDE_KIND_VALUES = ['permit', 'deny'] as const;
export type OverrideKind = (typeof OVERRIDE_KIND_VALUES)[number];

export interface OwnerAgreementInput {
  ownerId: string | number;
  /** Ceiling for this owner: what their agreement allows on the requested channel. */
  decision: 'permit' | 'deny';
  label?: string;
}

export interface ContentUseDecisionRecord {
  writtenPermission: PermissionStatus;
  interimStatus: PermissionStatus;
  approvedUse: ApprovedUse;
  permittedWebsite: boolean;
  permittedSocial: boolean;
  effectiveFrom?: string | null;
  effectiveUntil?: string | null;
  identifiesMinor?: boolean;
  noPermissionNeeded?: boolean;
  removalFlaggedAt?: string | null;
  removalReason?: string | null;
  overrideKind?: OverrideKind | null;
  overrideStart?: string | null;
  overrideEnd?: string | null;
  overrideAdmin?: string | null;
  overrideReason?: string | null;
  overrideBatchId?: string | null;
  creditWording?: string | null;
  /** When people are pictured: false means this layer denies. Undefined = not applicable. */
  peoplePicturedPermitted?: boolean | null;
}

export interface ResolveContentUseDecisionInput {
  channel: UseChannel;
  record: ContentUseDecisionRecord;
  /** Linked owners; empty/undefined = no owner ceiling. Multi uses the strictest. */
  ownerAgreements?: OwnerAgreementInput[];
  /** Evaluation instant (ISO). Defaults to now. */
  now?: string | Date;
}

export interface ResolveContentUseDecisionResult {
  decision: UseDecision;
  writtenPermission: PermissionStatus;
  interimStatus: PermissionStatus;
  approvedUse: ApprovedUse;
  ownerLink: string | 'Multi' | 'none';
  pending: boolean;
  excludedChannels: string[];
  creditWording: string | null;
  effectiveFrom: string | null;
  effectiveUntil: string | null;
  identifiesMinor: boolean;
  basis: 'use_decision' | 'default';
  override: {
    kind: OverrideKind | null;
    until: string | null;
    batchId: string | null;
  };
  removalFlagged: boolean;
}

function asTime(value: string | Date | null | undefined): number | null {
  if (value == null || value === '') return null;
  const t = typeof value === 'string' ? Date.parse(value) : value.getTime();
  return Number.isFinite(t) ? t : null;
}

/** Nine-row mapping: written × interim → permit | deny (never "pending" as outcome). */
export function mapTwoColumnDecision(
  written: PermissionStatus,
  interim: PermissionStatus,
): 'permit' | 'deny' {
  if (written === 'granted' && interim === 'granted') return 'permit';
  if (written === 'denied' && interim === 'granted') return 'permit';
  if (written === 'pending' && interim === 'granted') return 'permit';
  return 'deny';
}

function channelAllowed(record: ContentUseDecisionRecord, channel: UseChannel): boolean {
  const normalized = String(channel).toLowerCase();
  if (normalized === 'website') {
    return record.approvedUse !== 'Social Only' && record.permittedWebsite === true;
  }
  if (normalized === 'social') {
    return record.approvedUse !== 'Website Only' && record.permittedSocial === true;
  }
  // Unknown channels: only ALL with both flags.
  return record.approvedUse === 'ALL' && record.permittedWebsite && record.permittedSocial;
}

function excludedChannelsFor(record: ContentUseDecisionRecord): string[] {
  const out: string[] = [];
  if (!record.permittedWebsite || record.approvedUse === 'Social Only') out.push('website');
  if (!record.permittedSocial || record.approvedUse === 'Website Only') out.push('social');
  return out;
}

function withinEffectiveWindow(record: ContentUseDecisionRecord, nowMs: number): boolean {
  const from = asTime(record.effectiveFrom);
  const until = asTime(record.effectiveUntil);
  if (from != null && nowMs < from) return false;
  if (until != null && nowMs > until) return false;
  return true;
}

function activeOverride(
  record: ContentUseDecisionRecord,
  nowMs: number,
): { kind: OverrideKind; until: string | null; batchId: string | null } | null {
  if (!record.overrideKind) return null;
  const start = asTime(record.overrideStart);
  if (start == null || nowMs < start) return null;
  const end = asTime(record.overrideEnd);
  if (record.overrideKind === 'permit') {
    // Override-permit requires end; after end it expires (returns to deny path).
    if (end == null || nowMs > end) return null;
    if (!record.overrideAdmin || !record.overrideReason) return null;
  } else {
    // Override-deny may be open-ended.
    if (end != null && nowMs > end) return null;
    if (!record.overrideAdmin || !record.overrideReason) return null;
  }
  return {
    kind: record.overrideKind,
    until: record.overrideEnd ?? null,
    batchId: record.overrideBatchId ?? null,
  };
}

function ownerLinkLabel(owners: OwnerAgreementInput[] | undefined): string | 'Multi' | 'none' {
  if (!owners || owners.length === 0) return 'none';
  if (owners.length === 1) return owners[0].label ?? String(owners[0].ownerId);
  return 'Multi';
}

function ownerCeilingPermits(owners: OwnerAgreementInput[] | undefined): boolean {
  if (!owners || owners.length === 0) return true;
  // Least-permitted / Multi = strictest: any deny blocks.
  return owners.every((o) => o.decision === 'permit');
}

/**
 * Resolve whether an asset may be used on a channel from a loaded master record.
 * Pure: no I/O. Least-permitted wins across layers; active override-deny beats override-permit.
 */
export function resolveContentUseDecision(
  input: ResolveContentUseDecisionInput,
): ResolveContentUseDecisionResult {
  const { record, channel } = input;
  const nowMs = asTime(input.now ?? new Date()) ?? Date.now();
  const owners = input.ownerAgreements ?? [];

  const written = record.writtenPermission;
  const interim = record.interimStatus;
  const pending = written === 'pending' || interim === 'pending';
  const removalFlagged = Boolean(record.removalFlaggedAt);
  const override = activeOverride(record, nowMs);

  const layersPermit: boolean[] = [];

  // Two-column master mapping.
  layersPermit.push(mapTwoColumnDecision(written, interim) === 'permit');

  // no_permission_needed short-circuits status deny only when true (still subject to other layers).
  if (record.noPermissionNeeded === true) {
    layersPermit.push(true);
  }

  // Channel / approved_use.
  layersPermit.push(channelAllowed(record, channel));

  // Effective window.
  layersPermit.push(withinEffectiveWindow(record, nowMs));

  // Minor flag: deny while set (product surfaces stay dark until an explicit later Go).
  if (record.identifiesMinor === true) layersPermit.push(false);

  // People pictured.
  if (record.peoplePicturedPermitted === false) layersPermit.push(false);

  // Owner ceiling.
  layersPermit.push(ownerCeilingPermits(owners));

  // Removal flag always denies (and is not overridden by override-permit).
  if (removalFlagged) layersPermit.push(false);

  let decision: UseDecision = layersPermit.every(Boolean) ? 'permit' : 'deny';

  if (override) {
    if (override.kind === 'deny') {
      decision = 'deny';
    } else if (override.kind === 'permit' && !removalFlagged) {
      // Override-permit can lift status/owner/channel/date/minor layers, not removal.
      decision = 'permit';
    }
  }

  return {
    decision,
    writtenPermission: written,
    interimStatus: interim,
    approvedUse: record.approvedUse,
    ownerLink: ownerLinkLabel(owners),
    pending,
    excludedChannels: excludedChannelsFor(record),
    creditWording: record.creditWording ?? null,
    effectiveFrom: record.effectiveFrom ?? null,
    effectiveUntil: record.effectiveUntil ?? null,
    identifiesMinor: Boolean(record.identifiesMinor),
    basis: 'use_decision',
    override: {
      kind: override?.kind ?? null,
      until: override?.until ?? null,
      batchId: override?.batchId ?? null,
    },
    removalFlagged,
  };
}

function asFlag(value: unknown): boolean {
  return value === 1 || value === true;
}

function asText(value: unknown): string | null {
  if (value == null || value === '') return null;
  return String(value);
}

function asTimeMs(value: string | Date | null | undefined): number | null {
  return asTime(value);
}

/**
 * Map a D1 `content_use_decision` row onto the master record.
 * Column names stay in this file so callers do not become extra decision sites.
 */
export function contentUseDecisionRecordFromRow(
  row: Record<string, unknown>,
): ContentUseDecisionRecord {
  return {
    writtenPermission: row.written_permission as PermissionStatus,
    interimStatus: row.interim_status as PermissionStatus,
    approvedUse: row.approved_use as ApprovedUse,
    permittedWebsite: asFlag(row.permitted_website),
    permittedSocial: asFlag(row.permitted_social),
    effectiveFrom: asText(row.effective_from),
    effectiveUntil: asText(row.effective_until),
    identifiesMinor: asFlag(row.identifies_minor),
    noPermissionNeeded: asFlag(row.no_permission_needed),
    removalFlaggedAt: asText(row.removal_flagged_at),
    removalReason: asText(row.removal_reason),
    overrideKind: (row.override_kind as OverrideKind | null) ?? null,
    overrideStart: asText(row.override_start),
    overrideEnd: asText(row.override_end),
    overrideAdmin: asText(row.override_admin),
    overrideReason: asText(row.override_reason),
    overrideBatchId: asText(row.override_batch_id),
  };
}

/**
 * Owner ceiling for one channel from a current agreement row.
 * Only a current, in-window, granted agreement covering the channel permits.
 */
export function ownerAgreementCeilingFromRow(
  agreement: Record<string, unknown> | null | undefined,
  channel: UseChannel,
  nowMs: number,
): 'permit' | 'deny' {
  if (!agreement || agreement.status !== 'granted') return 'deny';
  const from = asTimeMs(asText(agreement.effective_from));
  const until = asTimeMs(asText(agreement.effective_until));
  if (from != null && nowMs < from) return 'deny';
  if (until != null && nowMs > until) return 'deny';
  const approvedUse = agreement.approved_use as ApprovedUse;
  const normalized = String(channel).toLowerCase();
  if (normalized === 'website') {
    return approvedUse !== 'Social Only' && asFlag(agreement.permitted_website) ? 'permit' : 'deny';
  }
  return approvedUse !== 'Website Only' && asFlag(agreement.permitted_social) ? 'permit' : 'deny';
}

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
}

function channelFlagsForApprovedUse(approvedUse: ApprovedUse): { website: 0 | 1; social: 0 | 1 } {
  if (approvedUse === 'Website Only') return { website: 1, social: 0 };
  if (approvedUse === 'Social Only') return { website: 0, social: 1 };
  return { website: 1, social: 1 };
}

export interface ContentUseDecisionBackfillWrite {
  kind: 'content_item' | 'photo';
  id: number | string;
  writtenPermission: PermissionStatus;
  interimStatus: PermissionStatus;
  approvedUse: ApprovedUse;
  identifiesMinor?: boolean | number;
  noPermissionNeeded?: boolean | number;
  removalFlaggedAt?: string | null;
  removalReason?: string | null;
  notes: string;
}

/**
 * INSERT SQL for a backfill row. Channel-column names stay in this file so
 * scripts do not become extra decision sites (#6206 / #6199).
 */
export function contentUseDecisionBackfillInsertSql(row: ContentUseDecisionBackfillWrite): string {
  const flags = channelFlagsForApprovedUse(row.approvedUse);
  const itemCol = row.kind === 'photo' ? 'photo_id' : 'content_item_id';
  const otherCol = row.kind === 'photo' ? 'content_item_id' : 'photo_id';
  const identifiesMinor = row.identifiesMinor ? 1 : 0;
  const noPermissionNeeded = row.noPermissionNeeded ? 1 : 0;
  return `INSERT INTO content_use_decision (
    ${itemCol}, ${otherCol}, written_permission, interim_status, approved_use,
    permitted_website, permitted_social, identifies_minor, no_permission_needed,
    removal_flagged_at, removal_reason, notes
  )
  SELECT ${sqlLiteral(row.id)}, NULL, ${sqlLiteral(row.writtenPermission)}, ${sqlLiteral(row.interimStatus)},
         ${sqlLiteral(row.approvedUse)}, ${flags.website}, ${flags.social},
         ${identifiesMinor}, ${noPermissionNeeded},
         ${sqlLiteral(row.removalFlaggedAt ?? null)}, ${sqlLiteral(row.removalReason ?? null)}, ${sqlLiteral(row.notes)}
  WHERE NOT EXISTS (SELECT 1 FROM content_use_decision WHERE ${itemCol} = ${sqlLiteral(row.id)});`;
}
