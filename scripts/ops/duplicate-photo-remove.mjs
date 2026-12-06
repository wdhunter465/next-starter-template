#!/usr/bin/env node
/**
 * #4708: hide a near-duplicate photo in D1, then purge its B2 object (and row) after the hold.
 * Dry run by default. Production apply runs from OPS — Duplicate photo remove.
 *
 * Usage:
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
 *   node --experimental-strip-types scripts/ops/duplicate-photo-remove.mjs \
 *     --mode hide --issue 4708 --remove 857:aaaaaaaaaaaaaaaa --keep 855:bbbbbbbbbbbbbbbb
 *
 *   ... --mode purge --remove 857:aaaaaaaaaaaaaaaa [--keep 855:bbbbbbbbbbbbbbbb] [--hold-days 30] [--apply]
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
const { parseArgs, runHide, runPurge, renderReport } = await import('./duplicate-photo-remove-lib.mjs');

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const db = makeWranglerD1({ database: options.database, target: options.target, cwd: process.cwd() });
  const now = options.now ? new Date(options.now) : new Date();
  let report;
  if (options.mode === 'hide') {
    report = await runHide(db, {
      remove: options.remove,
      keep: options.keep,
      issue: options.issue,
      maxDistance: options.maxDistance,
      apply: options.apply,
      now,
    });
  } else {
    let deleteObject = async () => {
      throw new Error('dry run: no B2 deletion');
    };
    if (options.apply) {
      const b2 = requireB2(process.env);
      if (!b2.ok) throw new Error('--apply purge needs B2_ENDPOINT, B2_BUCKET, B2_KEY_ID and B2_APP_KEY.');
      deleteObject = (key) => deleteB2ObjectAllVersions(b2.cfg, key);
    }
    report = await runPurge(db, {
      remove: options.remove,
      keep: options.keep,
      holdDays: options.holdDays,
      apply: options.apply,
      now,
      deleteObject,
    });
  }
  console.log(renderReport(report));
  if (report.hidden) {
    console.log('\nBefore-state of the hidden row:');
    console.log(JSON.stringify(report.hidden.before, null, 2));
  }
  if (report.purged) {
    console.log('\nBefore-state of the purged row:');
    console.log(JSON.stringify(report.purged.before, null, 2));
  }
  if (report.failed) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
