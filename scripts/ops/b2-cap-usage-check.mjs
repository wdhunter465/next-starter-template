#!/usr/bin/env node
// B2 daily download-cap usage check (#5704, monitoring gap 5).
//
// Cap facts (Product Authority, 2026-12-05 on #5704 / #5664):
// - Paid Backblaze plan (credit card added 2026-12-05).
// - Daily download cap: $1/day. Monthly hard maximum: $60.
// - Alert thresholds: 70% and 90% of the daily download budget.
//
// Usage percent comes from Backblaze Usage Report CSVs in bucket
// `b2-reports-<accountId>` when readable with the repo B2 key. Same-day live
// coverage also probes one object from the media bucket: a download_cap refusal
// is treated as 100%. There is no public B2 API for live "bytes downloaded today".

import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { appendOpsStepSummary, escalateOpsRuntimeFailure } from '../ci/ops_runtime_escalation.mjs';

export const ESCALATION_TITLE = 'OPS — B2 download cap usage alert';
export const REPORTS_UNAVAILABLE_TITLE = 'OPS — B2 usage reports not readable for cap check';

/** Documented Backblaze B2 download price used to convert the $1/day cap into bytes. */
export const DEFAULT_DOWNLOAD_PRICE_PER_GB_USD = 0.01;
/** Product Authority daily download dollar cap (#5704). */
export const DEFAULT_DAILY_DOWNLOAD_CAP_USD = 1;
export const THRESHOLD_WARN = 0.7;
export const THRESHOLD_CRITICAL = 0.9;

export function dailyBudgetBytes({
  capUsd = DEFAULT_DAILY_DOWNLOAD_CAP_USD,
  pricePerGbUsd = DEFAULT_DOWNLOAD_PRICE_PER_GB_USD,
} = {}) {
  if (!(capUsd > 0) || !(pricePerGbUsd > 0)) throw new Error('cap and price must be positive');
  return (capUsd / pricePerGbUsd) * 1e9;
}

export function usagePercent(downloadedBytes, budgetBytes) {
  if (!(budgetBytes > 0)) return null;
  const n = Number(downloadedBytes);
  if (!Number.isFinite(n) || n < 0) return null;
  return n / budgetBytes;
}

export function alertLevel(percent, { warn = THRESHOLD_WARN, critical = THRESHOLD_CRITICAL } = {}) {
  if (percent == null || !Number.isFinite(percent)) return 'none';
  if (percent >= critical) return 'critical';
  if (percent >= warn) return 'warn';
  return 'none';
}

export function utcDateString(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

/** Parse a Usage Report CSV; prefer the account row (empty bucket_id). */
export function parseUsageCsv(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;
  const headers = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const rows = lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    const row = {};
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? '';
    });
    return row;
  });
  const accountRow =
    rows.find((row) => !String(row.bucket_id || '').trim()) ||
    rows.find((row) => String(row.bucket_name || '').trim() === '') ||
    rows[0];
  if (!accountRow) return null;
  const downloaded =
    Number(accountRow.downloaded_bytes) ||
    Math.round(Number(accountRow.downloaded_gb || 0) * 1e9) ||
    0;
  return {
    date: accountRow.date || null,
    downloaded_bytes: downloaded,
    bucket_count: rows.filter((row) => String(row.bucket_id || '').trim()).length,
  };
}

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

export function classifyB2Refusal(code, message) {
  const blob = `${code ?? ''} ${message ?? ''}`.toLowerCase();
  if (/cap|quota|download.?limit|bandwidth|too many download/.test(blob)) return 'download_cap';
  if (/accessdenied|unauthorized|forbidden|not authorized|permission/.test(blob)) return 'permission';
  return 'other';
}

export async function authorizeAccount({ keyId, appKey, fetchImpl = fetch } = {}) {
  const basic = Buffer.from(`${keyId}:${appKey}`).toString('base64');
  const res = await fetchImpl('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', {
    method: 'GET',
    headers: { Authorization: `Basic ${basic}` },
  });
  if (!res.ok) throw new Error(`b2_authorize_account refused: ${res.status}`);
  const body = await res.json();
  const accountId = typeof body?.accountId === 'string' ? body.accountId : '';
  if (!accountId) throw new Error('b2_authorize_account missing accountId');
  return { accountId };
}

function awsEnv(env) {
  return {
    ...process.env,
    AWS_ACCESS_KEY_ID: env.B2_KEY_ID,
    AWS_SECRET_ACCESS_KEY: env.B2_APP_KEY,
    AWS_EC2_METADATA_DISABLED: 'true',
    AWS_DEFAULT_REGION: deriveRegion(env.B2_ENDPOINT) || 'us-east-1',
    AWS_ENDPOINT_URL: env.B2_ENDPOINT,
  };
}

function deriveRegion(endpoint) {
  try {
    const host = new URL(endpoint).hostname;
    const match = host.match(/^s3\.([^.]+)\.backblazeb2\.com$/);
    return match?.[1] || null;
  } catch {
    return null;
  }
}

export function runAws(args, { env, spawnImpl = spawnSync } = {}) {
  const result = spawnImpl('aws', args, {
    encoding: 'utf8',
    env: awsEnv(env),
  });
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

export function readUsageReportForDate(date, { env, accountId, spawnImpl = spawnSync } = {}) {
  const bucket = `b2-reports-${accountId}`;
  const prefix = `${date}/`;
  const list = runAws(
    ['s3api', 'list-objects-v2', '--bucket', bucket, '--prefix', prefix, '--max-keys', '20', '--output', 'json'],
    { env, spawnImpl },
  );
  if (!list.ok) {
    return { ok: false, reason: 'list_failed', detail: list.stderr.trim().slice(0, 240) };
  }
  let payload;
  try {
    payload = JSON.parse(list.stdout || '{}');
  } catch {
    return { ok: false, reason: 'list_unreadable' };
  }
  const keys = (payload.Contents || [])
    .map((item) => item.Key)
    .filter((key) => typeof key === 'string' && /usage\.account-/i.test(key));
  if (!keys.length) return { ok: false, reason: 'no_usage_file', bucket, prefix };
  const key = keys.sort().at(-1);
  const cp = runAws(['s3', 'cp', `s3://${bucket}/${key}`, '-'], { env, spawnImpl });
  if (!cp.ok) {
    return { ok: false, reason: 'cp_failed', detail: cp.stderr.trim().slice(0, 240), bucket, key };
  }
  const parsed = parseUsageCsv(cp.stdout);
  if (!parsed) return { ok: false, reason: 'parse_failed', bucket, key };
  return { ok: true, bucket, key, ...parsed };
}

export const ACCESS_LOG_BUCKET = 'lougehrigfanclub-access-logs';
export const ACCESS_LOG_PREFIX = 'access-logs/';
const MAX_LOG_FILES = 400;

/** Split one S3-style access log line into fields: "quoted" and [bracketed] parts stay whole. */
export function splitAccessLogLine(line) {
  const out = [];
  const re = /"([^"]*)"|\[([^\]]*)\]|(\S+)/g;
  let m;
  while ((m = re.exec(line)) !== null) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** Bytes sent on object downloads in one access log file's text. Field 8 = operation, field 12 = bytes sent (#6031 layout, 2026-12-22). */
export function sumDownloadBytes(text) {
  let bytes = 0;
  let gets = 0;
  let lines = 0;
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    lines += 1;
    const f = splitAccessLogLine(line);
    if (f[6] !== 'REST.GET.OBJECT') continue;
    gets += 1;
    const n = Number(f[11]);
    if (Number.isFinite(n) && n > 0) bytes += n;
  }
  return { bytes, gets, lines };
}

function awsLogsEnv(env) {
  return {
    ...process.env,
    AWS_ACCESS_KEY_ID: env.B2_LOGS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: env.B2_LOGS_APP_KEY,
    AWS_EC2_METADATA_DISABLED: 'true',
    AWS_DEFAULT_REGION: deriveRegion(env.B2_ENDPOINT) || 'us-east-1',
    AWS_ENDPOINT_URL: env.B2_ENDPOINT,
  };
}

/**
 * Download bytes for one UTC day from the bucket access logs (#6031), read with the read-only log key.
 * Delivery can lag by hours, so a same-day figure is a lower bound (partial: true).
 */
export function readAccessLogsForDate(date, { env, spawnImpl = spawnSync } = {}) {
  if (!String(env.B2_LOGS_KEY_ID || '').trim() || !String(env.B2_LOGS_APP_KEY || '').trim()) {
    return { ok: false, reason: 'logs_key_missing' };
  }
  const bucket = env.B2_LOGS_BUCKET || ACCESS_LOG_BUCKET;
  const run = (args) => {
    const r = spawnImpl('aws', args, { encoding: 'utf8', env: awsLogsEnv(env), maxBuffer: 64 * 1024 * 1024 });
    return { ok: r.status === 0, stdout: r.stdout || '', stderr: r.stderr || '' };
  };
  const list = run(['s3api', 'list-objects-v2', '--bucket', bucket, '--prefix', ACCESS_LOG_PREFIX, '--output', 'json']);
  if (!list.ok) return { ok: false, reason: 'logs_list_failed', detail: list.stderr.trim().slice(0, 240) };
  let payload;
  try {
    payload = JSON.parse(list.stdout || '{}');
  } catch {
    return { ok: false, reason: 'logs_list_unreadable' };
  }
  const [y, mo, d] = date.split('-');
  const marker = `/${y}/${mo}/${d}/`;
  const keys = (payload.Contents || [])
    .map((item) => item.Key)
    .filter((key) => typeof key === 'string' && key.includes(marker))
    .slice(0, MAX_LOG_FILES);
  let bytes = 0;
  let gets = 0;
  let lines = 0;
  for (const key of keys) {
    const cp = run(['s3', 'cp', `s3://${bucket}/${key}`, '-']);
    if (!cp.ok) return { ok: false, reason: 'logs_read_failed', detail: cp.stderr.trim().slice(0, 240) };
    const sum = sumDownloadBytes(cp.stdout);
    bytes += sum.bytes;
    gets += sum.gets;
    lines += sum.lines;
  }
  return {
    ok: true,
    source: 'access_logs',
    key: `${ACCESS_LOG_PREFIX} ${date} (${keys.length} files, ${gets} downloads)`,
    downloaded_bytes: bytes,
    files: keys.length,
    gets,
    lines,
    partial: true,
  };
}

export async function probeDownloadCap({ env, fetchImpl = fetch, spawnImpl = spawnSync } = {}) {
  const list = runAws(
    ['s3api', 'list-objects-v2', '--bucket', env.B2_BUCKET, '--max-keys', '1', '--output', 'json'],
    { env, spawnImpl },
  );
  if (!list.ok) {
    const refusal = classifyB2Refusal('', list.stderr);
    return { ok: false, at_cap: refusal === 'download_cap', reason: 'list_failed', detail: list.stderr.trim().slice(0, 240) };
  }
  let key;
  try {
    key = JSON.parse(list.stdout || '{}')?.Contents?.[0]?.Key;
  } catch {
    key = null;
  }
  if (!key) return { ok: true, at_cap: false, reason: 'empty_bucket' };

  // Sign with aws s3 presign (short-lived) and GET the object.
  const presign = runAws(
    ['s3', 'presign', `s3://${env.B2_BUCKET}/${key}`, '--expires-in', '60'],
    { env, spawnImpl },
  );
  if (!presign.ok) {
    const refusal = classifyB2Refusal('', presign.stderr);
    return { ok: false, at_cap: refusal === 'download_cap', reason: 'presign_failed', detail: presign.stderr.trim().slice(0, 240) };
  }
  const url = (presign.stdout || '').trim().split(/\s+/).pop();
  let res;
  try {
    res = await fetchImpl(url, { method: 'GET', headers: { Range: 'bytes=0-0' } });
  } catch (error) {
    return { ok: false, at_cap: false, reason: 'fetch_error', detail: String(error?.message || error).slice(0, 240) };
  }
  if (res.ok || res.status === 206) return { ok: true, at_cap: false, status: res.status, key };
  const text = await res.text().catch(() => '');
  const kind = classifyB2Refusal(String(res.status), text);
  return {
    ok: false,
    at_cap: kind === 'download_cap',
    status: res.status,
    reason: kind,
    key,
  };
}

export function buildReport({
  checkedAt,
  budgetBytes,
  usage,
  probe,
  level,
  percent,
  caps,
}) {
  const lines = [
    '## B2 download cap usage check',
    '',
    `- Checked at: ${checkedAt}`,
    `- Daily download cap: $${caps.capUsd}/day (Product Authority #5704)`,
    `- Monthly hard maximum: $${caps.monthlyMaxUsd}`,
    `- Paid-plan note: credit card added 2026-12-05 (still capped)`,
    `- Download price used for byte budget: $${caps.pricePerGbUsd}/GB`,
    `- Daily byte budget: ${budgetBytes}`,
    `- Usage source: ${usage?.ok ? `${usage.source === 'access_logs' ? 'access logs' : 'report'} ${usage.key}${usage.partial ? ' (delivery can lag by hours, so today is a lower bound)' : ''}` : `unavailable (${usage?.reason || 'n/a'}${usage?.logs_reason ? `; logs: ${usage.logs_reason}` : ''})`}`,
    `- Downloaded bytes (report): ${usage?.ok ? usage.downloaded_bytes : 'n/a'}`,
    `- Usage percent: ${percent == null ? 'n/a' : `${(percent * 100).toFixed(1)}%`}`,
    `- Live probe at_cap: ${probe?.at_cap ? 'yes' : 'no'} (${probe?.reason || probe?.status || 'n/a'})`,
    `- Alert level: ${level}`,
  ];
  return lines.join('\n');
}

export function alertMarker(level, percent) {
  const pct = percent == null ? 'na' : percent.toFixed(3);
  return `<!-- b2-cap-usage:level=${level};pct=${pct} -->`;
}

export async function runCheck({
  env = process.env,
  now = new Date(),
  fetchImpl = fetch,
  spawnImpl = spawnSync,
  authorizeImpl = authorizeAccount,
} = {}) {
  const caps = {
    capUsd: Number(env.B2_DAILY_DOWNLOAD_CAP_USD || DEFAULT_DAILY_DOWNLOAD_CAP_USD),
    pricePerGbUsd: Number(env.B2_DOWNLOAD_PRICE_PER_GB_USD || DEFAULT_DOWNLOAD_PRICE_PER_GB_USD),
    monthlyMaxUsd: Number(env.B2_MONTHLY_HARD_MAX_USD || 60),
  };
  const budgetBytes = dailyBudgetBytes(caps);
  const required = ['B2_KEY_ID', 'B2_APP_KEY', 'B2_ENDPOINT', 'B2_BUCKET'];
  for (const name of required) {
    if (!String(env[name] || '').trim()) {
      return { ok: false, configured: false, problems: required.filter((n) => !String(env[n] || '').trim()) };
    }
  }

  const { accountId } = await authorizeImpl({
    keyId: env.B2_KEY_ID,
    appKey: env.B2_APP_KEY,
    fetchImpl,
  });

  const today = utcDateString(now);
  const yesterday = utcDateString(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  let usage = readUsageReportForDate(today, { env, accountId, spawnImpl });
  if (!usage.ok) {
    const prior = readUsageReportForDate(yesterday, { env, accountId, spawnImpl });
    if (prior.ok) usage = { ...prior, stale: true, requested_date: today };
  }
  if (!usage.ok || usage.stale) {
    // Usage reports are not available to this account (#5734); read the bucket access logs instead (#6031).
    const logs = readAccessLogsForDate(today, { env, spawnImpl });
    if (logs.ok) usage = logs;
    else if (!usage.ok) usage = { ...usage, logs_reason: logs.reason };
  }

  const probe = await probeDownloadCap({ env, fetchImpl, spawnImpl });
  let percent = usage.ok ? usagePercent(usage.downloaded_bytes, budgetBytes) : null;
  if (probe.at_cap) percent = Math.max(percent ?? 0, 1);
  const level = alertLevel(percent);
  const checkedAt = now.toISOString();
  const report = buildReport({ checkedAt, budgetBytes, usage, probe, level, percent, caps });

  return {
    ok: level === 'none' && !probe.at_cap,
    configured: true,
    accountIdPresent: Boolean(accountId),
    budgetBytes,
    usage,
    probe,
    percent,
    level,
    reportsReadable: Boolean(usage.ok),
    report,
    caps,
  };
}

async function findOpenIssue(title) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  if (!token || !repository) return null;
  const response = await fetch(`https://api.github.com/repos/${repository}/issues?state=open&per_page=100`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'lgfc-b2-cap-usage-check',
    },
  });
  if (!response.ok) throw new Error(`list issues failed: ${response.status}`);
  return (await response.json()).find((issue) => issue.title === title && !issue.pull_request) || null;
}

export async function escalateIfNeeded(
  result,
  {
    escalate = false,
    findOpenIssueImpl = findOpenIssue,
    escalateImpl = escalateOpsRuntimeFailure,
    appendSummaryImpl = appendOpsStepSummary,
  } = {},
) {
  appendSummaryImpl(result.report);
  if (!escalate) return { escalated: false };

  // Decision B (#6023 / #5734): unreadable usage reports are not an Ops failure.
  // Live download probe remains the check signal; Backblaze 75%/100% emails cover early warning.
  if (!result.reportsReadable) {
    appendSummaryImpl(
      'Usage reports unavailable; live download probe is the cap signal (Backblaze 75%/100% emails cover early warning).',
    );
  }

  if (result.level === 'none') return { escalated: false };

  const marker = alertMarker(result.level, result.percent);
  const open = await findOpenIssueImpl(ESCALATION_TITLE);
  if (open?.body?.includes(marker)) {
    console.log(`Same cap alert already open on #${open.number}; not re-posting.`);
    return { escalated: false, reused: open.number };
  }
  const priority = result.level === 'critical' ? 'ops:priority:1' : 'ops:priority:2';
  const outcome = await escalateImpl({
    workflowName: 'OPS — B2 cap usage check',
    title: ESCALATION_TITLE,
    runUrl: process.env.OPS_ESCALATION_RUN_URL || '',
    details: `${marker}\n${result.report}`,
    nextSteps: [
      'Confirm Backblaze Caps & Alerts and today\'s download usage in the console.',
      'Defer heavy B2-reading jobs; prefer Cloudflare `#5687` / `#5686` paths.',
      'Record recovery (usage under 70% or cap raised) and close this Issue.',
    ],
    labels: ['ops-runtime-failure', 'team:operations', priority],
  });
  console.log(JSON.stringify(outcome));
  return { escalated: true, outcome };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const escalate = argv.includes('--escalate');
  const result = await runCheck({ env });
  if (!result.configured) {
    console.error(`Not configured:\n- missing ${result.problems.join(', ')}`);
    return 2;
  }
  console.log(result.report);
  if (escalate) await escalateIfNeeded(result, { escalate: true });
  // Soft-fail the job when alerting so Scheduled Job Health sees a failure; warn is exit 1, critical exit 1.
  if (result.level !== 'none' || result.probe?.at_cap) return 1;
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
