// #4708: controlled duplicate-photo removal — hide in D1 first, purge B2 (+ row) after a hold.
//
// Product Authority Go 2026-12-05: flag and hide; purge after 30 days removes D1 row and B2 object;
// hide before any B2 delete; record before-state; reuse remove-photos safeguards (id+phash, dry-run,
// typed confirm, all B2 versions). Pure functions: database and B2 delete are injected for tests.
//
// Safety order:
//   1. Both photos named by id AND expected phash. Mismatch refuses.
//   2. Pair must be a near-duplicate (Hamming ≤ maxDistance). Not a near-duplicate → refuse.
//   3. Never delete/hide the keep photo; refuse if remove and keep share the same B2 key.
//   4. Hide writes publication_eligible=0 and is_matchup_eligible=-1 and a DUPLICATE_HIDDEN marker.
//      No B2 delete on hide.
//   5. Purge requires the marker and holdDays elapsed; then B2 delete (all versions), then D1 row
//      delete when content_inventory_media does not reference it (same FK care as migration 0086).
//      media_assets is kept so a re-upload is still flagged.

import { b2KeyFromUrl, phashFromTags } from './remove-photos-lib.mjs';

const PHASH_RE = /^[0-9a-f]{16}$/;
const HIDDEN_MARKER = 'DUPLICATE_HIDDEN:';
export const DEFAULT_MAX_DISTANCE = 10;
export const DEFAULT_HOLD_DAYS = 30;

/** Hamming distance between two 16-hex dHash strings. */
export function hammingDistanceHex(hashA, hashB) {
  const a = BigInt(`0x${hashA}`);
  const b = BigInt(`0x${hashB}`);
  let xor = a ^ b;
  let distance = 0;
  while (xor > 0n) {
    distance += Number(xor & 1n);
    xor >>= 1n;
  }
  return distance;
}

/** "9691:2aec4a52da66b255" -> { id, phash }. */
export function parsePhotoRef(text, label = 'photo') {
  const raw = String(text ?? '').trim();
  const [idText, phash, extra] = raw.split(':');
  const id = Number(idText);
  if (extra !== undefined || !Number.isInteger(id) || id <= 0) {
    throw new Error(`Bad ${label} "${raw}": use <id>:<16-hex phash>.`);
  }
  if (!PHASH_RE.test(String(phash ?? '').toLowerCase())) {
    throw new Error(`Bad perceptual hash for ${label} ${id}: need 16 hex digits.`);
  }
  return { id, phash: phash.toLowerCase() };
}

export function parseArgs(argv) {
  const options = {
    database: 'lgfc_lite',
    target: 'remote',
    apply: false,
    mode: null,
    remove: null,
    keep: null,
    issue: null,
    maxDistance: DEFAULT_MAX_DISTANCE,
    holdDays: DEFAULT_HOLD_DAYS,
    now: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--database') options.database = argv[++i];
    else if (arg === '--local') options.target = 'local';
    else if (arg === '--remote') options.target = 'remote';
    else if (arg === '--apply') options.apply = true;
    else if (arg === '--mode') options.mode = String(argv[++i] || '').toLowerCase();
    else if (arg === '--remove') options.remove = parsePhotoRef(argv[++i], 'remove');
    else if (arg === '--keep') options.keep = parsePhotoRef(argv[++i], 'keep');
    else if (arg === '--issue') options.issue = Number(argv[++i]);
    else if (arg === '--max-distance') options.maxDistance = Number(argv[++i]);
    else if (arg === '--hold-days') options.holdDays = Number(argv[++i]);
    else if (arg === '--now') options.now = String(argv[++i]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.mode !== 'hide' && options.mode !== 'purge') {
    throw new Error('--mode must be hide or purge.');
  }
  if (!options.remove) throw new Error('--remove <id>:<phash> is required.');
  if (options.mode === 'hide' && !options.keep) throw new Error('--keep <id>:<phash> is required for hide.');
  if (options.mode === 'hide' && (!Number.isInteger(options.issue) || options.issue <= 0)) {
    throw new Error('--issue <number> is required for hide (recorded in the marker).');
  }
  if (!Number.isInteger(options.maxDistance) || options.maxDistance < 0 || options.maxDistance > 64) {
    throw new Error('--max-distance must be an integer from 0 to 64.');
  }
  if (!Number.isInteger(options.holdDays) || options.holdDays < 0) {
    throw new Error('--hold-days must be a non-negative integer.');
  }
  return options;
}

export function buildHiddenMarker({ keepId, hiddenAt, issue }) {
  return `${HIDDEN_MARKER} keep=${keepId}; hidden_at=${hiddenAt}; issue=#${issue}`;
}

/** Parse the first DUPLICATE_HIDDEN marker in rights_notes, or null. */
export function parseHiddenMarker(rightsNotes) {
  const text = String(rightsNotes ?? '');
  const idx = text.indexOf(HIDDEN_MARKER);
  if (idx < 0) return null;
  const chunk = text.slice(idx).split('|')[0].trim();
  const keep = /keep=(\d+)/.exec(chunk);
  const hiddenAt = /hidden_at=([^\s;]+)/.exec(chunk);
  const issue = /issue=#(\d+)/.exec(chunk);
  if (!keep || !hiddenAt) return null;
  return {
    keepId: Number(keep[1]),
    hiddenAt: hiddenAt[1],
    issue: issue ? Number(issue[1]) : null,
    raw: chunk,
  };
}

export function appendRightsNote(existing, note) {
  const cur = String(existing ?? '').trim();
  if (!cur) return note;
  if (cur.includes(note)) return cur;
  return `${cur} | ${note}`;
}

export function holdElapsed(hiddenAt, holdDays, now = new Date()) {
  const start = Date.parse(hiddenAt);
  if (!Number.isFinite(start)) return false;
  const end = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(end)) return false;
  return end - start >= holdDays * 24 * 60 * 60 * 1000;
}

async function loadMatchedPhoto(db, entry, label) {
  const row = await db.prepare('SELECT * FROM photos WHERE id = ?').bind(entry.id).first();
  if (!row) return { id: entry.id, label, status: 'not_found' };
  const actual = phashFromTags(row.tags);
  if (actual !== entry.phash) {
    return { id: entry.id, label, status: 'phash_mismatch', expected: entry.phash, actual };
  }
  const b2Key = b2KeyFromUrl(row.url);
  if (!b2Key) return { id: entry.id, label, status: 'no_b2_key', url: row.url, before: row, phash: actual };
  return { id: entry.id, label, status: 'ok', b2Key, before: row, phash: actual };
}

/**
 * Plan and optionally apply a hide. Returns a report; never touches B2.
 */
export async function runHide(db, { remove, keep, issue, maxDistance = DEFAULT_MAX_DISTANCE, apply = false, now = new Date() }) {
  const report = {
    mode: apply ? 'hide-apply' : 'hide-dry-run',
    remove: null,
    keep: null,
    distance: null,
    marker: null,
    hidden: null,
    failed: null,
  };
  if (remove.id === keep.id) {
    report.failed = { error: 'remove and keep are the same photo id' };
    return report;
  }
  const removePlan = await loadMatchedPhoto(db, remove, 'remove');
  const keepPlan = await loadMatchedPhoto(db, keep, 'keep');
  report.remove = removePlan;
  report.keep = keepPlan;
  if (removePlan.status !== 'ok' || keepPlan.status !== 'ok') {
    report.failed = { error: 'pair not matched', remove: removePlan.status, keep: keepPlan.status };
    return report;
  }
  const distance = hammingDistanceHex(removePlan.phash, keepPlan.phash);
  report.distance = distance;
  if (distance > maxDistance) {
    report.failed = { error: 'not_near_duplicate', distance, maxDistance };
    return report;
  }
  if (removePlan.b2Key === keepPlan.b2Key) {
    report.failed = { error: 'same_b2_key', b2Key: removePlan.b2Key };
    return report;
  }
  if (Number(removePlan.before.publication_eligible) === 0 && Number(removePlan.before.is_matchup_eligible) < 0) {
    const existing = parseHiddenMarker(removePlan.before.rights_notes);
    if (existing) {
      report.marker = existing.raw;
      report.failed = { error: 'already_hidden', marker: existing };
      return report;
    }
  }
  const hiddenAt = (now instanceof Date ? now : new Date(now)).toISOString();
  const marker = buildHiddenMarker({ keepId: keep.id, hiddenAt, issue });
  report.marker = marker;
  if (!apply) return report;

  const nextNotes = appendRightsNote(removePlan.before.rights_notes, marker);
  await db
    .prepare(
      `UPDATE photos
       SET publication_eligible = 0,
           is_matchup_eligible = -1,
           rights_notes = ?
       WHERE id = ?`,
    )
    .bind(nextNotes, remove.id)
    .run();
  const after = await db.prepare('SELECT * FROM photos WHERE id = ?').bind(remove.id).first();
  if (!after || Number(after.publication_eligible) !== 0 || Number(after.is_matchup_eligible) >= 0) {
    report.failed = { error: 'hide_not_confirmed' };
    return report;
  }
  report.hidden = { id: remove.id, before: removePlan.before, after, keepId: keep.id, b2Key: removePlan.b2Key };
  return report;
}

/**
 * Plan and optionally apply a purge of an already-hidden duplicate after the hold.
 * Uses remove-photos-style id+phash matching; deletes B2 then the photos row when safe.
 */
export async function runPurge(db, { remove, keep = null, holdDays = DEFAULT_HOLD_DAYS, apply = false, now = new Date(), deleteObject }) {
  const report = {
    mode: apply ? 'purge-apply' : 'purge-dry-run',
    remove: null,
    keep: null,
    marker: null,
    holdDays,
    holdOk: false,
    purged: null,
    failed: null,
  };
  const removePlan = await loadMatchedPhoto(db, remove, 'remove');
  report.remove = removePlan;
  if (removePlan.status !== 'ok' && removePlan.status !== 'no_b2_key') {
    // not_found / phash_mismatch still block; no_b2_key may still allow D1-only cleanup after hold
    if (removePlan.status !== 'no_b2_key') {
      report.failed = { error: `remove ${removePlan.status}` };
      return report;
    }
  }
  if (Number(removePlan.before?.publication_eligible) !== 0 || Number(removePlan.before?.is_matchup_eligible) >= 0) {
    report.failed = { error: 'not_hidden' };
    return report;
  }
  const marker = parseHiddenMarker(removePlan.before?.rights_notes);
  report.marker = marker;
  if (!marker) {
    report.failed = { error: 'missing_hidden_marker' };
    return report;
  }
  if (keep) {
    const keepPlan = await loadMatchedPhoto(db, keep, 'keep');
    report.keep = keepPlan;
    if (keepPlan.status !== 'ok') {
      report.failed = { error: `keep ${keepPlan.status}` };
      return report;
    }
    if (marker.keepId !== keep.id) {
      report.failed = { error: 'keep_mismatch', markerKeepId: marker.keepId, keepId: keep.id };
      return report;
    }
    if (removePlan.b2Key && keepPlan.b2Key && removePlan.b2Key === keepPlan.b2Key) {
      report.failed = { error: 'same_b2_key', b2Key: removePlan.b2Key };
      return report;
    }
  } else if (marker.keepId) {
    const keepRow = await db.prepare('SELECT * FROM photos WHERE id = ?').bind(marker.keepId).first();
    if (keepRow) {
      const keepKey = b2KeyFromUrl(keepRow.url);
      report.keep = { id: marker.keepId, status: 'ok', b2Key: keepKey, before: keepRow };
      if (removePlan.b2Key && keepKey && removePlan.b2Key === keepKey) {
        report.failed = { error: 'same_b2_key', b2Key: removePlan.b2Key };
        return report;
      }
    }
  }
  report.holdOk = holdElapsed(marker.hiddenAt, holdDays, now);
  if (!report.holdOk) {
    report.failed = { error: 'hold_not_elapsed', hiddenAt: marker.hiddenAt, holdDays };
    return report;
  }

  // content_inventory_media has RESTRICT on photos(id); matchups may keep dangling ids (migration 0086).
  const inv = await db
    .prepare('SELECT COUNT(*) AS n FROM content_inventory_media WHERE media_id = ?')
    .bind(remove.id)
    .first()
    .catch(() => ({ n: 0 }));
  const inventoryRefs = Number(inv?.n ?? 0);
  if (inventoryRefs > 0) {
    report.failed = { error: 'referenced_by_content_inventory_media', count: inventoryRefs };
    return report;
  }

  if (!apply) return report;
  if (typeof deleteObject !== 'function') {
    report.failed = { error: 'deleteObject_required_for_apply' };
    return report;
  }

  let b2VersionsDeleted = null;
  if (removePlan.b2Key) {
    const b2 = await deleteObject(removePlan.b2Key);
    b2VersionsDeleted = b2?.versionsDeleted ?? null;
  }
  await db.prepare('DELETE FROM photos WHERE id = ?').bind(remove.id).run();
  const gone = await db.prepare('SELECT id FROM photos WHERE id = ?').bind(remove.id).first();
  if (gone) {
    report.failed = { error: 'row_still_present_after_delete', b2VersionsDeleted };
    return report;
  }
  report.purged = {
    id: remove.id,
    b2Key: removePlan.b2Key ?? null,
    b2VersionsDeleted,
    before: removePlan.before,
    keepId: marker.keepId,
  };
  return report;
}

export function renderReport(report) {
  const lines = [`Mode: ${report.mode}.`];
  if (report.remove) {
    lines.push(
      `- remove ${report.remove.id}: ${report.remove.status}${report.remove.b2Key ? `; B2 ${report.remove.b2Key}` : ''}`,
    );
  }
  if (report.keep) {
    lines.push(
      `- keep ${report.keep.id}: ${report.keep.status}${report.keep.b2Key ? `; B2 ${report.keep.b2Key}` : ''}`,
    );
  }
  if (report.distance != null) lines.push(`- distance: ${report.distance}`);
  if (report.marker) lines.push(`- marker: ${typeof report.marker === 'string' ? report.marker : report.marker.raw || JSON.stringify(report.marker)}`);
  if (report.holdDays != null) lines.push(`- holdDays: ${report.holdDays}; holdOk: ${report.holdOk}`);
  if (report.hidden) lines.push(`- HIDDEN photo ${report.hidden.id} (keep ${report.hidden.keepId}); B2 not deleted`);
  if (report.purged) {
    lines.push(
      `- PURGED photo ${report.purged.id} (keep ${report.purged.keepId}); B2 versions deleted: ${report.purged.b2VersionsDeleted}`,
    );
  }
  if (report.failed) lines.push(`- REFUSED ${JSON.stringify(report.failed)}`);
  return lines.join('\n');
}
