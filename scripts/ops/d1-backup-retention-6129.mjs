#!/usr/bin/env node
/**
 * #6129 — 30-day retention for D1 backup objects in the private R2 bucket.
 *
 * Daily exports land at `d1-backups/<database>/<timestamp>/backup.sql` plus a
 * checksum sidecar (`scripts/ci/d1_backup_phase2_export_upload_3268.mjs`). This
 * script lists that prefix, marks objects older than 30 days, and, only when
 * `RETENTION_APPLY=confirm`, deletes those expired objects. The default is a
 * dry run: it reports what would be removed and writes nothing.
 *
 * This never writes to, restores into, or otherwise mutates Production D1.
 * Secret values are never logged. Live prune of the backup bucket is an
 * operator run after merge, not an automatic side effect of the daily export.
 *
 * Required env (names only): R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
 * R2_BUCKET_NAME, CLOUDFLARE_ACCOUNT_ID (alias CF_ACCOUNT_ID).
 */

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { AwsClient } from '../../functions/_lib/aws4fetch.ts';
import {
  extractS3ErrorCode,
  findBlankAfterTrim,
  parseListObjectsV2Page,
  redactSecrets,
} from '../ci/d1_backup_r2_phase1_preflight_3268.mjs';

export const RESULT_JSON_PATH = 'd1-backup-retention-6129-result.json';
export const RESULT_MD_PATH = 'd1-backup-retention-6129-result.md';
export const RETENTION_DAYS = 30;
export const BACKUP_PREFIX = 'd1-backups/';

const TIMESTAMP_RE = /(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)/;

function aliasEnv(primary, aliases) {
  if (process.env[primary]) return;
  for (const name of aliases) {
    if (process.env[name]) {
      process.env[primary] = process.env[name];
      return;
    }
  }
}

export function requireRetentionEnv(env = process.env) {
  return ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'CLOUDFLARE_ACCOUNT_ID'].filter(
    (name) => !env[name],
  );
}

export function timestampFromBackupKey(key) {
  const match = String(key || '').match(TIMESTAMP_RE);
  return match ? match[1] : null;
}

/** Convert the export script's colon-stripped ISO stamp back to a Date. */
export function parseBackupTimestamp(stamp) {
  const raw = String(stamp || '');
  const iso = raw.replace(
    /^(\d{4}-\d{2}-\d{2}T)(\d{2})-(\d{2})-(\d{2})-(\d{3}Z)$/,
    '$1$2:$3:$4.$5',
  );
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

export function isExpiredBackupKey(key, now = new Date(), retentionDays = RETENTION_DAYS) {
  if (!String(key || '').startsWith(BACKUP_PREFIX)) return false;
  const stamp = timestampFromBackupKey(key);
  const when = stamp ? parseBackupTimestamp(stamp) : null;
  if (!when) return false;
  const ageMs = now.getTime() - when.getTime();
  return ageMs > retentionDays * 24 * 60 * 60 * 1000;
}

export function selectExpiredKeys(keys, now = new Date(), retentionDays = RETENTION_DAYS) {
  return (keys || []).filter((key) => isExpiredBackupKey(key, now, retentionDays));
}

export function parseContinuationToken(xml) {
  const match = String(xml || '').match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/);
  return match ? match[1].trim() : '';
}

export function buildResultMarkdown(result) {
  const lines = [
    '<!-- d1-backup-retention-6129 -->',
    '## #6129 D1 backup 30-day retention',
    '',
    `- Checked at: ${result.checkedAt}`,
    `- Mode: ${result.apply ? 'APPLY (delete expired objects)' : 'DRY RUN (no deletes)'}`,
    `- Retention: ${result.retentionDays} days`,
    `- Objects listed under \`${BACKUP_PREFIX}\`: ${result.listedCount}`,
    `- Expired objects: ${result.expiredCount}`,
    `- Deleted objects: ${result.deletedCount}`,
    `- This never writes to Production D1. Secret values are not included.`,
    '',
    '### Expired keys',
    '',
  ];
  if (!result.expiredKeys.length) {
    lines.push('- none');
  } else {
    for (const key of result.expiredKeys) lines.push(`- \`${key}\``);
  }
  if (result.failureReason) {
    lines.push('', '### Failure', '', `- ${result.failureReason}`);
  }
  return lines.join('\n');
}

function failClosed(message) {
  console.error(`FAIL-CLOSED: ${message}`);
  console.error('No Production D1 write was attempted. Secret values are never logged.');
  process.exitCode = 1;
}

async function listAllBackupKeys({ aws, endpoint, bucketName, redact }) {
  const keys = [];
  let token = '';
  for (let page = 0; page < 50; page += 1) {
    const params = new URLSearchParams({
      'list-type': '2',
      prefix: BACKUP_PREFIX,
      'max-keys': '1000',
    });
    if (token) params.set('continuation-token', token);
    const pathBucket = bucketName.split('/').map(encodeURIComponent).join('/');
    const url = `${endpoint}/${pathBucket}?${params.toString()}`;
    const res = await aws.fetch(url, { method: 'GET' });
    const xml = await res.text();
    if (!res.ok) {
      const code = extractS3ErrorCode(xml);
      throw new Error(redact(code ? `ListObjectsV2 HTTP ${res.status}: ${code}` : `ListObjectsV2 HTTP ${res.status}`));
    }
    const parsed = parseListObjectsV2Page(xml);
    keys.push(...parsed.keys);
    token = parseContinuationToken(xml);
    if (!parsed.isTruncated || !token) break;
  }
  return keys;
}

async function deleteKey({ aws, endpoint, bucketName, key, redact }) {
  const pathBucket = bucketName.split('/').map(encodeURIComponent).join('/');
  const encodedKey = key.split('/').map(encodeURIComponent).join('/');
  const url = `${endpoint}/${pathBucket}/${encodedKey}`;
  const res = await aws.fetch(url, { method: 'DELETE' });
  if (res.ok || res.status === 404) return true;
  const xml = await res.text();
  const code = extractS3ErrorCode(xml);
  throw new Error(redact(code ? `DeleteObject HTTP ${res.status}: ${code}` : `DeleteObject HTTP ${res.status}`));
}

export async function main() {
  aliasEnv('CLOUDFLARE_ACCOUNT_ID', ['CF_ACCOUNT_ID']);
  const missing = requireRetentionEnv(process.env);
  if (missing.length) {
    failClosed(`missing required credential(s): ${missing.join(', ')} (values are never logged).`);
    return;
  }

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID.trim();
  const bucketName = process.env.R2_BUCKET_NAME.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY.trim();
  const blank = findBlankAfterTrim({
    R2_ACCESS_KEY_ID: accessKeyId,
    R2_SECRET_ACCESS_KEY: secretAccessKey,
    R2_BUCKET_NAME: bucketName,
    CLOUDFLARE_ACCOUNT_ID: accountId,
  });
  if (blank.length) {
    failClosed(`required credential(s) present but blank after trimming: ${blank.join(', ')} (values are never logged).`);
    return;
  }

  const apply = String(process.env.RETENTION_APPLY || '').trim() === 'confirm';
  const redact = (text) => redactSecrets(text, [accountId, bucketName, accessKeyId, secretAccessKey]);
  const aws = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto' });
  const endpoint = `https://${accountId}.r2.cloudflarestorage.com`;

  const result = {
    checkedAt: new Date().toISOString(),
    apply,
    retentionDays: RETENTION_DAYS,
    listedCount: 0,
    expiredCount: 0,
    deletedCount: 0,
    expiredKeys: [],
    failureReason: '',
  };

  try {
    const keys = await listAllBackupKeys({ aws, endpoint, bucketName, redact });
    result.listedCount = keys.length;
    result.expiredKeys = selectExpiredKeys(keys);
    result.expiredCount = result.expiredKeys.length;
    if (apply) {
      for (const key of result.expiredKeys) {
        await deleteKey({ aws, endpoint, bucketName, key, redact });
        result.deletedCount += 1;
      }
    }
  } catch (error) {
    result.failureReason = redact(error?.message || String(error));
    failClosed(result.failureReason);
  }

  fs.writeFileSync(RESULT_JSON_PATH, `${JSON.stringify(result, null, 2)}\n`);
  fs.writeFileSync(RESULT_MD_PATH, `${buildResultMarkdown(result)}\n`);
  if (!result.failureReason) {
    console.log(
      `OK: retention ${apply ? 'applied' : 'dry-run'}; listed ${result.listedCount}, expired ${result.expiredCount}, deleted ${result.deletedCount}.`,
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().then(() => {
    if (process.exitCode) process.exit(process.exitCode);
  });
}
