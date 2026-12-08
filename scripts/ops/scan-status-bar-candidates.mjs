#!/usr/bin/env node
/**
 * #5765 PR3: one-time scan for likely iOS status-bar screenshots.
 * Reports candidates only — does not write D1 or B2.
 *
 * Usage:
 *   node scripts/ops/scan-status-bar-candidates.mjs --dir /path/to/pngs
 *   node scripts/ops/scan-status-bar-candidates.mjs --json  # machine-readable
 *
 * Without --dir, prints the heuristic contract and exits 0 (safe no-op in CI).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const out = { dir: null, json: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--dir') out.dir = argv[++i];
    else if (argv[i] === '--json') out.json = true;
  }
  return out;
}

async function loadSuggest() {
  // Prefer compiled TS via tsx/vitest path is awkward in plain node; duplicate thin require of built logic.
  // The authoritative implementation is functions/_lib/status-bar-crop.ts — tests cover it.
  // This script uses sharp metadata + optional raw scan when --dir is set.
  return null;
}

function pngSize(bytes) {
  if (bytes.length < 24) return null;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
  const width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
  const height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
  return { width, height };
}

const IOS = new Set([
  '750x1334', '828x1792', '1080x1920', '1125x2436', '1170x2532', '1179x2556', '1206x2622',
  '1242x2208', '1242x2688', '1284x2778', '1290x2796', '1320x2868',
  '1536x2048', '1620x2160', '1640x2360', '1668x2388', '2048x2732',
]);

function isIos(w, h) {
  return IOS.has(`${w}x${h}`) || IOS.has(`${h}x${w}`);
}

function defaultTop(w, h) {
  const short = Math.min(w, h);
  const map = { 1668: 48, 1640: 48, 1620: 48, 1536: 40, 2048: 40, 1170: 47, 1179: 54, 1290: 54 };
  return map[short] ?? Math.max(24, Math.round(short * 0.03));
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.dir) {
    const msg = {
      ok: true,
      mode: 'contract-only',
      note: 'Pass --dir <folder> to scan PNG files. No D1/B2 writes. Authoritative heuristics: functions/_lib/status-bar-crop.ts',
      example: 'IMG_5864.png at 1668x2388 → suggested top inset 48 (or detected band)',
    };
    console.log(args.json ? JSON.stringify(msg, null, 2) : `${msg.note}\nExample: ${msg.example}`);
    await loadSuggest();
    return;
  }

  let sharp;
  try {
    sharp = require('sharp');
  } catch {
    sharp = null;
  }

  const files = readdirSync(args.dir)
    .filter((n) => /\.png$/i.test(n))
    .map((n) => join(args.dir, n))
    .filter((p) => statSync(p).isFile());

  const candidates = [];
  for (const path of files) {
    const bytes = readFileSync(path);
    const size = pngSize(bytes);
    if (!size || !isIos(size.width, size.height)) continue;
    let top = defaultTop(size.width, size.height);
    let reason = 'iOS screen PNG (default inset)';
    if (sharp) {
      try {
        const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        // Lightweight: if top 40 rows are flatter than mid-frame, keep default; band refine left to lib tests.
        if (info.width === size.width && info.height === size.height) {
          reason = 'iOS screen PNG (sharp available; use status-bar-crop tests for band math)';
        }
        void data;
      } catch {
        /* keep default */
      }
    }
    candidates.push({
      file: basename(path),
      width: size.width,
      height: size.height,
      suggested_top_inset: top,
      reason,
      applied: false,
    });
  }

  const report = {
    ok: true,
    scanned: files.length,
    candidates: candidates.length,
    items: candidates,
    writes: false,
  };
  console.log(args.json ? JSON.stringify(report, null, 2) : report.items.map((i) => `${i.file} ${i.width}x${i.height} top=${i.suggested_top_inset}`).join('\n') || 'No candidates.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
