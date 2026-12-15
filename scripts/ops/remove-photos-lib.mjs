// #5651: remove photos that were uploaded in error, from D1 and from Backblaze (B2).
//
// Product Authority direction (2026-11-05): record management never hand-edits rows; it goes through a
// governed tool or an Issue-linked workflow. This is that tool for photos with no archive record, which the
// archive sweep (#5098) cannot reach. Pure functions: the database and the B2 delete are passed in, so tests
// need no network.
//
// Safety, in order:
//   1. Every photo is named by id AND one proof of identity: its expected perceptual hash (`phash:<16 hex>` in
//      photos.tags) or, when the row has no hash, its exact stored file name. A row that differs is refused, so
//      a typo in an id can never delete the wrong photo.
//   2. A photo that anything still points at is refused (reported as referenced), never unlinked.
//   3. All photos are checked first. If any is not removable, nothing is deleted (apply or not).
//   4. Order is B2 object (all versions), then the photos row. A failure part way leaves a state a re-run
//      finishes: the row is still there and a B2 delete of a missing object is a no-op.
//   5. Each removed row's full before-state is returned so the run keeps a record.

const PHASH_RE = /^[0-9a-f]{16}$/;
const FILE_RE = /^[A-Za-z0-9._()-]{1,200}$/;
const MAX_PHOTOS = 25;

export function parseArgs(argv) {
  const options = { database: 'lgfc_lite', target: 'remote', apply: false, keepMediaAssets: false, photos: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--database') options.database = argv[++i];
    else if (arg === '--local') options.target = 'local';
    else if (arg === '--remote') options.target = 'remote';
    else if (arg === '--apply') options.apply = true;
    else if (arg === '--keep-media-assets') options.keepMediaAssets = true;
    else if (arg === '--photos') options.photos = parsePhotos(argv[++i]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.photos.length === 0) throw new Error('--photos is required, for example --photos 9691:2aec4a52da66b255');
  return options;
}

/**
 * "9691:2aec4a52da66b255,9689:file=LGFC_1234_Name.jpg" -> [{ id, phash } | { id, file }].
 * A photo is named by id and one proof of identity: its 16-hex perceptual hash, or, for a row that has no
 * `phash:` tag (the LGFC_ discovery uploads), the exact stored file name (#6115).
 */
export function parsePhotos(text) {
  const parts = String(text ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error('--photos is empty.');
  if (parts.length > MAX_PHOTOS) throw new Error(`At most ${MAX_PHOTOS} photos per run.`);
  const seen = new Set();
  return parts.map((part) => {
    const cut = part.indexOf(':');
    const idText = cut < 0 ? part : part.slice(0, cut);
    const proof = cut < 0 ? undefined : part.slice(cut + 1);
    const id = Number(idText);
    if (!Number.isInteger(id) || id <= 0) throw new Error(`Bad photo "${part}": use <id>:<16-hex phash> or <id>:file=<file name>.`);
    if (seen.has(id)) throw new Error(`Photo ${id} is listed twice.`);
    let entry;
    if (proof !== undefined && proof.startsWith('file=')) {
      const file = proof.slice(5);
      if (!FILE_RE.test(file)) throw new Error(`Bad file name for photo ${id}: letters, digits, dot, dash, underscore and parentheses only.`);
      entry = { id, file };
    } else {
      if (proof !== undefined && proof.includes(':')) throw new Error(`Bad photo "${part}": use <id>:<16-hex phash> or <id>:file=<file name>.`);
      if (!PHASH_RE.test(String(proof ?? '').toLowerCase())) throw new Error(`Bad perceptual hash for photo ${id}: need 16 hex digits.`);
      entry = { id, phash: proof.toLowerCase() };
    }
    seen.add(id);
    return entry;
  });
}

/** First `phash:<hex>` token in the comma-separated tags, lower case, or null. */
export function phashFromTags(tags) {
  for (const raw of String(tags ?? '').split(',')) {
    const token = raw.trim();
    if (token.toLowerCase().startsWith('phash:')) return token.slice(6).toLowerCase();
  }
  return null;
}

/** The B2 object key from a stored photo url: the path after the bucket name. Null if it cannot be read. */
export function b2KeyFromUrl(url) {
  try {
    const parts = new URL(String(url)).pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    return parts.slice(1).map(decodeURIComponent).join('/');
  } catch {
    return null;
  }
}

const REFERENCE_CHECKS = [
  { table: 'content_inventory_media', sql: 'SELECT COUNT(*) AS n FROM content_inventory_media WHERE media_id = ?', args: (p) => [p.id] },
  { table: 'weekly_matchups', sql: 'SELECT COUNT(*) AS n FROM weekly_matchups WHERE photo_a_id = ? OR photo_b_id = ?', args: (p) => [p.id, p.id] },
  { table: 'milestones', sql: 'SELECT COUNT(*) AS n FROM milestones WHERE photo_id = ?', args: (p) => [p.id] },
  { table: 'matchup_entries', sql: 'SELECT COUNT(*) AS n FROM matchup_entries WHERE photo_id = ?', args: (p) => [p.id] },
  { table: 'join_requests', sql: 'SELECT COUNT(*) AS n FROM join_requests WHERE profile_photo_id = ?', args: (p) => [p.id] },
  // champion_photo_ids is a text list: a loose match can only block a removal, never allow one by mistake.
  { table: 'matchup_tournaments', sql: 'SELECT COUNT(*) AS n FROM matchup_tournaments WHERE champion_photo_ids LIKE ?', args: (p) => [`%${p.id}%`] },
  { table: 'media_assets', sql: 'SELECT COUNT(*) AS n FROM media_assets WHERE b2_key = ?', args: (p) => [p.b2Key] },
];

async function tablesPresent(db) {
  const names = REFERENCE_CHECKS.map((c) => `'${c.table}'`).join(',');
  const res = await db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name IN (${names})`).all();
  return new Set((res.results ?? []).map((r) => r.name));
}

/** Checks one photo. Returns { id, status, ... }: ok | not_found | phash_mismatch | no_b2_key | referenced. */
export async function planPhoto(db, entry, present, { keepMediaAssets = false } = {}) {
  const row = await db.prepare('SELECT * FROM photos WHERE id = ?').bind(entry.id).first();
  if (!row) return { id: entry.id, status: 'not_found' };
  if (entry.file !== undefined) {
    const key = b2KeyFromUrl(row.url);
    const storedFile = key ? key.split('/').pop() : null;
    if (storedFile !== entry.file) return { id: entry.id, status: 'file_mismatch', expectedFile: entry.file, storedFile };
  }
  const actual = phashFromTags(row.tags);
  if (entry.file === undefined && actual !== entry.phash) return { id: entry.id, status: 'phash_mismatch', expected: entry.phash, actual, title: row.title ?? null, url: row.url ?? null };
  const b2Key = b2KeyFromUrl(row.url);
  if (!b2Key) return { id: entry.id, status: 'no_b2_key', url: row.url };
  const refs = {};
  for (const check of REFERENCE_CHECKS) {
    if (!present.has(check.table)) continue;
    // #6115: with the switch, a media_assets record no longer blocks removal; the record itself is kept.
    if (keepMediaAssets && check.table === 'media_assets') continue;
    const r = await db.prepare(check.sql).bind(...check.args({ id: entry.id, b2Key })).first();
    const n = Number(r?.n ?? 0);
    if (n > 0) refs[check.table] = n;
  }
  if (Object.keys(refs).length > 0) return { id: entry.id, status: 'referenced', refs };
  return { id: entry.id, status: 'ok', b2Key, before: row };
}

/**
 * Plans every photo; removes them only when apply is true and every one is removable.
 * Returns { mode, plans, removed, failed }.
 */
export async function runRemoval(db, entries, { deleteObject, apply = false, keepMediaAssets = false } = {}) {
  const present = await tablesPresent(db);
  const plans = [];
  for (const entry of entries) plans.push(await planPhoto(db, entry, present, { keepMediaAssets }));
  const report = { mode: apply ? 'apply' : 'dry-run', plans, removed: [], failed: [] };
  const blocked = plans.filter((p) => p.status !== 'ok');
  if (blocked.length > 0) {
    report.failed = blocked.map((p) => ({ id: p.id, error: `not removable: ${p.status}` }));
    return report;
  }
  if (!apply) return report;
  for (const plan of plans) {
    try {
      const b2 = await deleteObject(plan.b2Key);
      await db.prepare('DELETE FROM photos WHERE id = ?').bind(plan.id).run();
      const gone = await db.prepare('SELECT id FROM photos WHERE id = ?').bind(plan.id).first();
      if (gone) throw new Error('row still present after delete');
      report.removed.push({ id: plan.id, b2Key: plan.b2Key, b2VersionsDeleted: b2?.versionsDeleted ?? null, before: plan.before });
    } catch (error) {
      report.failed.push({ id: plan.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return report;
}

export function renderReport(report) {
  const lines = [`Mode: ${report.mode}. Removable: ${report.plans.filter((p) => p.status === 'ok').length} of ${report.plans.length}. Removed: ${report.removed.length}. Failed: ${report.failed.length}.`];
  for (const p of report.plans) {
    if (p.status === 'ok') lines.push(`- photo ${p.id}: matched; B2 object ${p.b2Key}; not referenced`);
    else lines.push(`- photo ${p.id}: REFUSED (${p.status})${p.refs ? ` ${JSON.stringify(p.refs)}` : ''}${p.status === 'file_mismatch' ? ` expected file ${p.expectedFile}, stored file ${p.storedFile ?? 'none'}` : ''}${p.status === 'phash_mismatch' ? ` expected ${p.expected}, stored phash ${p.actual ?? 'none'}, title ${JSON.stringify(p.title ?? null)}, url ${p.url ?? 'none'}` : ''}`);
  }
  for (const r of report.removed) lines.push(`- photo ${r.id}: REMOVED (B2 versions deleted: ${r.b2VersionsDeleted}); row recorded below`);
  for (const f of report.failed) lines.push(`- photo ${f.id}: FAILED ${f.error}`);
  return lines.join('\n');
}
