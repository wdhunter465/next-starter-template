#!/usr/bin/env node
/**
 * social-metrics-collect.mjs (#5721)
 *
 * Keeps the weekly social performance history for the four accounts (Facebook Page, Instagram,
 * Pinterest, X). Rows are append-only JSON lines, one file per month of the week start, under
 * data/social-metrics/. A row is never rewritten or removed; a later reading of the same week
 * (more days of data) is a new row with a later data_through, and the dashboard shows the latest.
 *
 * Raw counts only: no personal data, no secrets. A metric a source cannot supply is null, never 0.
 *
 * Usage: node scripts/ops/social-metrics-collect.mjs add <rows.json> [--dir data/social-metrics]
 *        (rows.json is an array of rows, read by the scheduled collector from Buffer and Zapier)
 */

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PLATFORMS = ['facebook', 'instagram', 'pinterest', 'x'];
export const SOURCES = ['buffer', 'zapier', 'meta'];
export const METRICS = ['posts', 'impressions', 'reactions', 'comments', 'clicks', 'saves', 'reposts', 'engagement_rate'];
export const DEFAULT_DIR = 'data/social-metrics';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Problems with one row, or an empty list when it is valid. */
export function validateRow(row) {
  const problems = [];
  if (!row || typeof row !== 'object') return ['row is not an object'];
  if (!PLATFORMS.includes(row.platform)) problems.push(`platform must be one of ${PLATFORMS.join(', ')}`);
  if (!SOURCES.includes(row.source)) problems.push(`source must be one of ${SOURCES.join(', ')}`);
  for (const f of ['week_start', 'data_through']) {
    if (!DATE.test(String(row[f] ?? ''))) problems.push(`${f} must be YYYY-MM-DD`);
  }
  if (DATE.test(String(row.week_start ?? '')) && new Date(`${row.week_start}T00:00:00Z`).getUTCDay() !== 1) {
    problems.push('week_start must be a Monday');
  }
  if (DATE.test(String(row.week_start ?? '')) && DATE.test(String(row.data_through ?? '')) && row.data_through < row.week_start) {
    problems.push('data_through is before week_start');
  }
  for (const m of METRICS) {
    const v = row[m];
    if (v !== null && v !== undefined && !(typeof v === 'number' && Number.isFinite(v) && v >= 0)) {
      problems.push(`${m} must be a number of 0 or more, or null`);
    }
  }
  return problems;
}

/** Normalises a row: every metric present, a missing one is null. Extra fields are dropped. */
export function normaliseRow(row) {
  const out = {
    week_start: row.week_start,
    data_through: row.data_through,
    platform: row.platform,
    source: row.source,
  };
  for (const m of METRICS) out[m] = row[m] ?? null;
  out.note = typeof row.note === 'string' && row.note ? row.note : null;
  return out;
}

export function rowKey(row) {
  return [row.platform, row.source, row.week_start, row.data_through].join('|');
}

export function monthFile(row) {
  return `${row.week_start.slice(0, 7)}.jsonl`;
}

/** Every stored row, oldest file first. Lines that are not valid rows are reported, not dropped silently. */
export function loadRows(dir = DEFAULT_DIR) {
  const rows = [];
  const bad = [];
  if (!existsSync(dir)) return { rows, bad };
  for (const name of readdirSync(dir).filter((n) => /^\d{4}-\d{2}\.jsonl$/.test(n)).sort()) {
    readFileSync(join(dir, name), 'utf8').split('\n').forEach((line, i) => {
      if (!line.trim()) return;
      try {
        const row = JSON.parse(line);
        const problems = validateRow(row);
        if (problems.length) bad.push({ file: name, line: i + 1, problems });
        else rows.push(row);
      } catch {
        bad.push({ file: name, line: i + 1, problems: ['not valid JSON'] });
      }
    });
  }
  return { rows, bad };
}

/**
 * Appends valid rows that are not already stored. Never rewrites a file. Returns what happened to
 * each input row so the caller can name every account that could not be written.
 */
export function appendRows(inputRows, dir = DEFAULT_DIR) {
  const { rows: existing } = loadRows(dir);
  const seen = new Set(existing.map(rowKey));
  const result = { added: [], skipped: [], invalid: [] };
  for (const raw of inputRows) {
    const problems = validateRow(raw);
    if (problems.length) {
      result.invalid.push({ row: raw, problems });
      continue;
    }
    const row = normaliseRow(raw);
    const key = rowKey(row);
    if (seen.has(key)) {
      result.skipped.push(key);
      continue;
    }
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, monthFile(row)), `${JSON.stringify(row)}\n`);
    seen.add(key);
    result.added.push(key);
  }
  return result;
}

function main(argv) {
  const [cmd, file, ...rest] = argv;
  const dirIdx = rest.indexOf('--dir');
  const dir = resolve(dirIdx >= 0 ? rest[dirIdx + 1] : DEFAULT_DIR);
  if (cmd !== 'add' || !file) {
    console.error('Usage: social-metrics-collect.mjs add <rows.json> [--dir data/social-metrics]');
    return 2;
  }
  const input = JSON.parse(readFileSync(file, 'utf8'));
  const result = appendRows(Array.isArray(input) ? input : [input], dir);
  console.log(JSON.stringify({ added: result.added.length, skipped: result.skipped.length, invalid: result.invalid }, null, 2));
  return result.invalid.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
