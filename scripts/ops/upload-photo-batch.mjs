#!/usr/bin/env node
/**
 * #6416: upload the image files of one committed photo batch (data/photo-batches/<id>/batch.json)
 * to Production B2 and record each as a `photos` row, with the temporary approved use decision
 * (written pending, interim granted, as 0121 and 0123; Product Authority, 2027-01-01). One file at a time; a re-run skips files already recorded (photo_id = content SHA).
 *
 * Rows follow the admin bulk upload defaults (rights_hold 1, rights_status unreviewed, unpublished); the
 * use decision (content_use_decision) is what carries the temporary permission. It never deletes anything.
 *
 * Usage: node --experimental-strip-types scripts/ops/upload-photo-batch.mjs <batch_id> [--apply]
 * Needs CLOUDFLARE_* and B2_* in the environment (the workflow provides them). Default is a dry run.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { register } from 'node:module';

register(
  `data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && !/\\.(?:js|mjs|cjs|json|ts|tsx)$/i.test(specifier)) {
    try { return await nextResolve(specifier + '.ts', context); } catch { return nextResolve(specifier, context); }
  }
  return nextResolve(specifier, context);
}
`)}`,
  import.meta.url,
);

export function sqlString(v) {
  return v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;
}

export function loadBatch(batchId, root = process.cwd()) {
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(batchId || '')) throw new Error('batch_id must be a lowercase slug');
  const dir = path.join(root, 'data', 'photo-batches', batchId);
  const batch = JSON.parse(fs.readFileSync(path.join(dir, 'batch.json'), 'utf8'));
  if (!Array.isArray(batch.photos) || batch.photos.length === 0 || batch.photos.length > 50) throw new Error('batch needs 1 to 50 photos');
  return { dir, batch };
}

export const GRANT_NOTE = 'temporary approved state, 2027-01-01, pending CMG and Gehrig estate updates (#6416)';

export function decisionSql(photoRowId) {
  return `UPDATE content_use_decision SET written_permission = 'pending', interim_status = 'granted',
  notes = CASE WHEN notes IS NULL OR notes = '' THEN ${sqlString(GRANT_NOTE)} ELSE notes || ' | ' || ${sqlString(GRANT_NOTE)} END,
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE photo_id = ${Number(photoRowId)} AND identifies_minor = 0 AND removal_flagged_at IS NULL;`;
}

function d1(sql) {
  const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'lgfc_lite', '--remote', '--yes', '--json', '--command', sql], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`wrangler d1 failed: ${(r.stderr || r.stdout || '').slice(0, 400)}`);
  const parsed = JSON.parse(r.stdout);
  return parsed[0]?.results ?? [];
}

async function main() {
  const [batchId] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const apply = process.argv.includes('--apply');
  const { dir, batch } = loadBatch(batchId);
  const { requireB2, putB2Object } = await import('../../functions/_lib/b2.ts');
  const { publicUrlForRenditionKey } = await import('../../functions/_lib/content-inventory-media.ts');
  const { buildPhotoObjectKey } = await import('../../functions/_lib/content-pipeline-media-key.ts');
  const b2 = requireB2(process.env);
  if (apply && !b2.ok) throw new Error('B2 is not configured');

  for (const p of batch.photos) {
    const bytes = fs.readFileSync(path.join(dir, p.file));
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error(`${p.file} is not a JPEG`);
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    const existing = d1(`SELECT id FROM photos WHERE photo_id = ${sqlString(sha)} LIMIT 1`);
    if (existing.length) { console.log(`${p.file}: already recorded as photos.id ${existing[0].id}, skipped`); continue; }
    if (!apply) { console.log(`${p.file}: DRY RUN, ${bytes.length} bytes, sha ${sha.slice(0, 12)}, would upload`); continue; }
    d1(`INSERT INTO photos (photo_id, url, source, description, tags, rights_notes, rights_hold, rights_hold_reason, publication_eligible, rights_status, is_memorabilia, is_matchup_eligible, source_filename, processed_at, title, year)
        VALUES (${sqlString(sha)}, ${sqlString(`pending://lgfc-batch/${sha}`)}, ${sqlString(batch.source)}, ${sqlString(p.title)}, ${sqlString(`batch:${batch.batch_id}`)}, ${sqlString(`Batch ${batch.batch_id} (#${batch.issue}). Temporary approved state (pending/granted), 2027-01-01.`)}, 1, 'bulk_upload_unpublished', 0, 'unreviewed', 0, 0, ${sqlString(p.file)}, datetime('now'), ${sqlString(p.title)}, ${sqlString(p.year ?? null)})`);
    const id = Number(d1(`SELECT id FROM photos WHERE photo_id = ${sqlString(sha)}`)[0].id);
    const key = buildPhotoObjectKey(id, p.file, 'jpg');
    await putB2Object(b2.cfg, { key, body: bytes, contentType: 'image/jpeg' });
    const url = publicUrlForRenditionKey(process.env, b2.cfg, key);
    d1(`UPDATE photos SET url = ${sqlString(url)} WHERE id = ${id}`);
    d1(decisionSql(id));
    const dec = d1(`SELECT written_permission w, interim_status i FROM content_use_decision WHERE photo_id = ${id}`);
    console.log(`${p.file}: photos.id ${id}, B2 key ${key}, decision ${dec[0]?.w}/${dec[0]?.i}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e?.message || e); process.exit(1); });
}
