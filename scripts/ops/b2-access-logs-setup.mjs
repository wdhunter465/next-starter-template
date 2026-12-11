#!/usr/bin/env node
// B2 bucket access logs setup (#6025). Phase 1 probe (read-only) and phase 2 apply (dry run by default).
// Prints no secrets. Product Authority direction 2026-12-11 covers one log bucket and logging on the photo bucket only.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runAws } from './b2-cap-usage-check.mjs';

export const DEFAULT_LOG_BUCKET = 'lougehrigfanclub-access-logs';
export const DEFAULT_LOG_PREFIX = 'access-logs/';
const WANTED_CAPABILITIES = ['listBuckets', 'writeBuckets', 'readBucketLogging', 'writeBucketLogging', 'listFiles', 'readFiles'];

/** Reduce a b2_authorize_account body to the facts the probe may print. Never returns tokens or the account id. */
export function summarizeAuth(body) {
  const allowed = body?.allowed ?? body?.apiInfo?.storageApi ?? {};
  const capabilities = Array.isArray(allowed.capabilities) ? [...allowed.capabilities].sort() : [];
  return {
    capabilities,
    missing: WANTED_CAPABILITIES.filter((c) => !capabilities.includes(c)),
    restrictedToBucket: allowed.bucketName ?? null,
    namePrefix: allowed.namePrefix ?? null,
  };
}

export function buildLoggingConfig(logBucket, prefix = DEFAULT_LOG_PREFIX) {
  return { LoggingEnabled: { TargetBucket: logBucket, TargetPrefix: prefix } };
}

/** Decide what apply would do. Pure: takes what the probe saw. */
export function planApply({ buckets, sourceBucket, logBucket, logging, summary }) {
  const steps = [];
  const problems = [];
  if (!buckets.includes(sourceBucket)) problems.push(`source bucket ${sourceBucket} is not visible to the key`);
  if (logBucket === sourceBucket) problems.push('log bucket must differ from the source bucket (endless log loop)');
  const exists = buckets.includes(logBucket);
  if (!exists) {
    if (summary.restrictedToBucket) problems.push(`key is restricted to bucket ${summary.restrictedToBucket}; it cannot create ${logBucket}`);
    else if (!summary.capabilities.includes('writeBuckets')) problems.push('key lacks writeBuckets; it cannot create the log bucket');
    steps.push(`create private bucket ${logBucket}`);
  }
  if (!summary.capabilities.includes('writeBucketLogging')) problems.push('key lacks writeBucketLogging; it cannot enable logging');
  const current = logging?.LoggingEnabled?.TargetBucket;
  if (current === logBucket) steps.length === 0 && steps.push('nothing to do: logging already points at the log bucket');
  else steps.push(`enable logging on ${sourceBucket} -> ${logBucket} (prefix ${DEFAULT_LOG_PREFIX})`);
  return { steps, problems, canApply: problems.length === 0 };
}

async function authorize(env, fetchImpl = fetch) {
  const basic = Buffer.from(`${env.B2_KEY_ID}:${env.B2_APP_KEY}`).toString('base64');
  const res = await fetchImpl('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', { headers: { Authorization: `Basic ${basic}` } });
  if (!res.ok) throw new Error(`b2_authorize_account refused: ${res.status}`);
  return summarizeAuth(await res.json());
}

const safe = (text) => String(text ?? '').replace(/\s+/g, ' ').slice(0, 240);

export async function run(env, { apply = false, runAwsImpl = runAws, fetchImpl = fetch } = {}) {
  const sourceBucket = env.B2_BUCKET;
  const logBucket = env.B2_LOG_BUCKET || DEFAULT_LOG_BUCKET;
  const lines = [`## B2 access logs ${apply ? 'apply' : 'probe'} (#6025)`, ''];
  const summary = await authorize(env, fetchImpl);
  lines.push(`- Key capabilities: ${summary.capabilities.join(', ') || 'none reported'}`);
  lines.push(`- Missing for this task: ${summary.missing.join(', ') || 'none'}`);
  lines.push(`- Key restricted to a single bucket: ${summary.restrictedToBucket ?? 'no'}`);

  const list = runAwsImpl(['s3api', 'list-buckets', '--output', 'json'], { env });
  let buckets = [];
  if (list.ok) {
    try { buckets = (JSON.parse(list.stdout).Buckets || []).map((b) => b.Name); } catch { /* reported below */ }
    lines.push(`- Buckets visible: ${buckets.join(', ') || 'none'}`);
  } else {
    lines.push(`- list-buckets failed: ${safe(list.stderr)}`);
  }

  const get = runAwsImpl(['s3api', 'get-bucket-logging', '--bucket', sourceBucket, '--output', 'json'], { env });
  let logging = null;
  if (get.ok) {
    try { logging = JSON.parse(get.stdout || '{}'); } catch { logging = null; }
    lines.push(`- Logging on ${sourceBucket}: ${logging?.LoggingEnabled ? `-> ${logging.LoggingEnabled.TargetBucket}` : 'not enabled'}`);
  } else {
    lines.push(`- get-bucket-logging failed (S3 logging calls may be unsupported or not permitted): ${safe(get.stderr)}`);
  }

  const plan = planApply({ buckets, sourceBucket, logBucket, logging, summary });
  lines.push('', `Plan (${apply ? 'will execute' : 'dry run, nothing changed'}):`, ...plan.steps.map((s) => `- ${s}`));
  if (plan.problems.length) lines.push('', 'Blockers:', ...plan.problems.map((p) => `- ${p}`));

  let ok = true;
  if (apply) {
    if (!plan.canApply) {
      lines.push('', 'Apply stopped: blockers above. Product Authority completes this step in the Backblaze console.');
      ok = false;
    } else {
      if (!buckets.includes(logBucket)) {
        const created = runAwsImpl(['s3api', 'create-bucket', '--bucket', logBucket], { env });
        lines.push(created.ok ? `- Created bucket ${logBucket}` : `- create-bucket failed: ${safe(created.stderr)}`);
        ok = created.ok;
      }
      if (ok && logging?.LoggingEnabled?.TargetBucket !== logBucket) {
        const put = runAwsImpl(['s3api', 'put-bucket-logging', '--bucket', sourceBucket, '--bucket-logging-status', JSON.stringify(buildLoggingConfig(logBucket))], { env });
        lines.push(put.ok ? `- Logging enabled on ${sourceBucket}` : `- put-bucket-logging failed: ${safe(put.stderr)}`);
        ok = put.ok;
      }
    }
  }
  return { ok, plan, report: lines.join('\n') };
}

async function main() {
  const env = process.env;
  for (const key of ['B2_ENDPOINT', 'B2_BUCKET', 'B2_KEY_ID', 'B2_APP_KEY']) {
    if (!env[key]) { console.error(`Not configured: missing ${key}`); return 2; }
  }
  const result = await run(env, { apply: process.argv.includes('--apply') });
  console.log(result.report);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${result.report}\n`);
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
