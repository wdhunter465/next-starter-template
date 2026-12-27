#!/usr/bin/env node
/**
 * social-metrics-sync.mjs (#6348, parent #5721)
 *
 * Copies weekly metrics rows from one data/social-metrics directory (the data branch
 * `social-metrics-history`, written by the collector workflows) into another (the one on `main`).
 * Append-only: a row already present (same platform, source, week and data_through) is skipped,
 * and nothing is ever rewritten or removed. Prints counts only.
 *
 * Usage: node scripts/ops/social-metrics-sync.mjs --from <dir> --to <dir>
 * Exit:  0 on success (added may be 0); 1 on a bad argument or an invalid row.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { appendRows, loadRows } from './social-metrics-collect.mjs';

/** Rows in `from` that are valid, added to `to`. Returns counts. */
export function syncRows(from, to) {
  const { rows, bad } = loadRows(from);
  const result = appendRows(rows, to);
  return { read: rows.length, added: result.added.length, skipped: result.skipped.length, invalid: result.invalid.length + bad.length };
}

function main(argv) {
  const get = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);
  const from = get('--from');
  const to = get('--to');
  if (!from || !to) {
    console.error('Usage: social-metrics-sync.mjs --from <dir> --to <dir>');
    return 1;
  }
  if (!existsSync(resolve(from))) {
    console.log(JSON.stringify({ read: 0, added: 0, skipped: 0, invalid: 0, note: 'source directory not found' }));
    return 0;
  }
  const out = syncRows(resolve(from), resolve(to));
  console.log(JSON.stringify(out));
  return out.invalid ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
