#!/usr/bin/env node
/**
 * #5651: removes photos uploaded in error from D1 and B2. Dry run by default: it checks every photo and
 * deletes nothing. Nothing is deleted without --apply. Running it against Production needs Product Authority's
 * Go on the authorizing Issue (#5651) and runs from the OPS — Remove photos workflow.
 *
 * Usage:
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
 *   B2_ENDPOINT=... B2_BUCKET=... B2_KEY_ID=... B2_APP_KEY=... \
 *   node --experimental-strip-types scripts/ops/remove-photos.mjs \
 *     --photos 9691:2aec4a52da66b255,9689:26ae9ebe3e260100 [--database lgfc_lite] [--remote|--local] [--apply] [--keep-media-assets]
 */
import path from 'node:path';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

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

const { makeWranglerD1 } = await import('../ci/wrangler-d1-adapter.mjs');
const { requireB2, deleteB2ObjectAllVersions } = await import('../../functions/_lib/b2.ts');
const { parseArgs, runRemoval, renderReport } = await import('./remove-photos-lib.mjs');

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const db = makeWranglerD1({ database: options.database, target: options.target, cwd: process.cwd() });
  let deleteObject = async () => {
    throw new Error('dry run: no B2 deletion');
  };
  if (options.apply) {
    const b2 = requireB2(process.env);
    if (!b2.ok) throw new Error('--apply needs B2_ENDPOINT, B2_BUCKET, B2_KEY_ID and B2_APP_KEY.');
    deleteObject = (key) => deleteB2ObjectAllVersions(b2.cfg, key);
  }
  const report = await runRemoval(db, options.photos, { deleteObject, apply: options.apply, keepMediaAssets: options.keepMediaAssets });
  console.log(renderReport(report));
  if (report.removed.length > 0) {
    console.log('\nBefore-state of each removed row (kept for the record):');
    console.log(JSON.stringify(report.removed, null, 2));
  }
  if (report.failed.length > 0) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
