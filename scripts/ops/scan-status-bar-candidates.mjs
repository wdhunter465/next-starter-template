#!/usr/bin/env node
/**
 * #5765 PR3: one-time scan for likely iOS status-bar screenshots.
 * Reports candidates only — does not write D1 or B2.
 *
 * Heuristics match functions/_lib/status-bar-crop.ts (PNG + iOS size + no camera EXIF).
 *
 * Usage:
 *   node scripts/ops/scan-status-bar-candidates.mjs --dir /path/to/pngs
 *   node scripts/ops/scan-status-bar-candidates.mjs --json
 *
 * Without --dir, prints the heuristic contract and exits 0 (safe no-op in CI).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';

function parseArgs(argv) {
  const out = { dir: null, json: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--dir') out.dir = argv[++i];
    else if (argv[i] === '--json') out.json = true;
  }
  return out;
}

const IOS_SCREEN_SIZES = [
  [750, 1334], [828, 1792], [1080, 1920], [1125, 2436], [1170, 2532], [1179, 2556], [1206, 2622],
  [1242, 2208], [1242, 2688], [1284, 2778], [1290, 2796], [1320, 2868],
  [1536, 2048], [1620, 2160], [1640, 2360], [1668, 2388], [2048, 2732],
];

const STATUS_BAR_TOP_BY_SHORT_EDGE = {
  750: 40, 828: 44, 1080: 48, 1125: 44, 1170: 47, 1179: 54, 1206: 54, 1242: 44,
  1284: 47, 1290: 54, 1320: 54, 1536: 40, 1620: 48, 1640: 48, 1668: 48, 2048: 40,
};

function isIosScreenSize(width, height) {
  return IOS_SCREEN_SIZES.some(([w, h]) => (width === w && height === h) || (width === h && height === w));
}

function defaultStatusBarTopInset(width, height) {
  const short = Math.min(width, height);
  return STATUS_BAR_TOP_BY_SHORT_EDGE[short] ?? Math.max(24, Math.round(short * 0.03));
}

function pngSize(bytes) {
  if (bytes.length < 24) return null;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
  const width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
  const height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
  return { width, height };
}

/** PNG eXIf / iTXt camera clues — aligned with functions/_lib/screenshot-detection.ts. */
function pngHasCameraData(bytes) {
  const text = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 65536))).toString('latin1');
  if (/eXIf/i.test(text)) return true;
  if (/Exif/i.test(text)) return true;
  if (/Make\0|Model\0|DateTime\0/.test(text)) return true;
  return false;
}

function suggestStatusBarCrop({ width, height, format, cameraData }) {
  if (!(width > 0 && height > 0)) {
    return { likely: false, reason: 'missing dimensions', suggestedTopInset: 0 };
  }
  if (String(format || '').toLowerCase() !== 'png') {
    return { likely: false, reason: 'not PNG', suggestedTopInset: 0 };
  }
  if (!isIosScreenSize(width, height)) {
    return { likely: false, reason: 'not an iOS screen size', suggestedTopInset: 0 };
  }
  if (cameraData) {
    return { likely: false, reason: 'has camera metadata', suggestedTopInset: 0 };
  }
  const top = defaultStatusBarTopInset(width, height);
  return {
    likely: true,
    reason: 'PNG at an iOS screen size with no camera data — likely status bar (default inset)',
    suggestedTopInset: top,
  };
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.dir) {
    const msg = {
      ok: true,
      mode: 'contract-only',
      note: 'Pass --dir <folder> to scan PNG files. No D1/B2 writes. Authoritative heuristics: functions/_lib/status-bar-crop.ts',
      example: 'IMG_5864.png at 1668x2388 → suggested top inset 48 (or detected band)',
      short_edge_defaults: STATUS_BAR_TOP_BY_SHORT_EDGE,
    };
    console.log(args.json ? JSON.stringify(msg, null, 2) : `${msg.note}\nExample: ${msg.example}`);
    return;
  }

  const files = readdirSync(args.dir)
    .filter((n) => /\.png$/i.test(n))
    .map((n) => join(args.dir, n))
    .filter((p) => statSync(p).isFile());

  const candidates = [];
  for (const path of files) {
    const bytes = readFileSync(path);
    const size = pngSize(bytes);
    if (!size) continue;
    const suggestion = suggestStatusBarCrop({
      width: size.width,
      height: size.height,
      format: 'png',
      cameraData: pngHasCameraData(bytes),
    });
    if (!suggestion.likely) continue;
    candidates.push({
      file: basename(path),
      width: size.width,
      height: size.height,
      suggested_top_inset: suggestion.suggestedTopInset,
      reason: suggestion.reason,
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
  console.log(
    args.json
      ? JSON.stringify(report, null, 2)
      : report.items.map((i) => `${i.file} ${i.width}x${i.height} top=${i.suggested_top_inset}`).join('\n') ||
          'No candidates.',
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
