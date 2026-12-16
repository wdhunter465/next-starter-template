#!/usr/bin/env node
/**
 * #6130 — B2 inventory and second copy.
 *
 * Lists every object in the Production B2 bucket (key, size, checksum), reads
 * bucket versioning and lifecycle state, and, only when `COPY_APPLY=confirm`,
 * copies each object to the private R2 backup bucket. The source bucket is
 * read-only: this script never PUTs, DELETEs, or changes B2 settings.
 *
 * Default is a dry run: inventory and policy reads, no destination writes.
 * Secret values are never logged. No Production D1 write.
 *
 * Required env (names only):
 *   B2_ENDPOINT, B2_BUCKET, B2_KEY_ID, B2_APP_KEY
 * Upload also needs: R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME,
 *   CLOUDFLARE_ACCOUNT_ID (alias CF_ACCOUNT_ID).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AwsClient } from '../../functions/_lib/aws4fetch.ts';
import {
  extractS3ErrorCode,
  findBlankAfterTrim,
  redactSecrets,
} from '../ci/d1_backup_r2_phase1_preflight_3268.mjs';

export const RESULT_JSON_PATH = 'b2-second-copy-6130-result.json';
export const RESULT_MD_PATH = 'b2-second-copy-6130-result.md';
export const INVENTORY_PATH = 'b2-second-copy-6130-inventory.json';
export const DEST_PREFIX = 'b2-second-copy/';

function aliasEnv(primary, aliases) {
  if (process.env[primary]) return;
  for (const name of aliases) {
    if (process.env[name]) {
      process.env[primary] = process.env[name];
      return;
    }
  }
}

export function requireSourceEnv(env = process.env) {
  return ['B2_ENDPOINT', 'B2_BUCKET', 'B2_KEY_ID', 'B2_APP_KEY'].filter((name) => !env[name]);
}

export function requireDestEnv(env = process.env) {
  return ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'CLOUDFLARE_ACCOUNT_ID'].filter(
    (name) => !env[name],
  );
}

export function isApplyConfirm(env = process.env) {
  return String(env.COPY_APPLY || '').trim() === 'confirm';
}

export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function backupTimestamp(now = new Date()) {
  return now.toISOString().replace(/[:.]/g, '-');
}

export function destObjectKey(timestamp, sourceKey) {
  return `${DEST_PREFIX}${timestamp}/objects/${sourceKey}`;
}

export function extractXmlTag(xml, tag) {
  const match = String(xml || '').match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return match ? match[1] : '';
}

export function parseContinuationToken(xml) {
  const match = String(xml || '').match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/);
  return match ? match[1] : '';
}

export function parseListedObjects(xml) {
  const objects = [];
  const parts = String(xml || '').split('<Contents>');
  for (let i = 1; i < parts.length; i += 1) {
    const block = parts[i].split('</Contents>')[0];
    const key = extractXmlTag(block, 'Key');
    if (!key) continue;
    objects.push({
      key,
      size: Number(extractXmlTag(block, 'Size') || 0),
      etag: extractXmlTag(block, 'ETag').replace(/"/g, ''),
      lastModified: extractXmlTag(block, 'LastModified'),
    });
  }
  return objects;
}

export function parseVersioningStatus(xml) {
  const status = extractXmlTag(xml, 'Status');
  return status || 'Disabled-or-unset';
}

export function parseLifecyclePresent(xml, status) {
  if (status === 404) return { enabled: false, rules: 0, note: 'No lifecycle configuration' };
  if (status !== 200) return { enabled: false, rules: 0, note: `Lifecycle read HTTP ${status}` };
  const rules = String(xml || '').split('<Rule>').length - 1;
  return { enabled: rules > 0, rules, note: rules > 0 ? 'Lifecycle rules present' : 'Lifecycle document empty' };
}

export function compareInventories(source, dest) {
  const destByKey = new Map((dest || []).map((row) => [row.key, row]));
  const missing = [];
  const checksumMismatch = [];
  for (const row of source || []) {
    const other = destByKey.get(row.key);
    if (!other) missing.push(row.key);
    else if (row.sha256 && other.sha256 && row.sha256 !== other.sha256) checksumMismatch.push(row.key);
  }
  return {
    sourceCount: (source || []).length,
    destCount: (dest || []).length,
    missing,
    checksumMismatch,
    match: missing.length === 0 && checksumMismatch.length === 0 && (source || []).length === (dest || []).length,
  };
}

function b2Region(endpoint) {
  return /^https:\/\/s3\.([a-z0-9-]+)\.backblazeb2\.com\/?$/.exec(String(endpoint || '').trim())?.[1] || '';
}

function encodeKey(key) {
  return String(key)
    .split('/')
    .map(encodeURIComponent)
    .join('/');
}

function redact(text, secrets) {
  return redactSecrets(String(text || ''), (secrets || []).filter(Boolean));
}

async function s3Fetch(aws, url, init = {}) {
  return aws.fetch(url, init);
}

export async function listAllObjects({ aws, endpoint, bucket }) {
  const objects = [];
  let token = '';
  for (;;) {
    const qs = new URLSearchParams({ 'list-type': '2', 'max-keys': '1000' });
    if (token) qs.set('continuation-token', token);
    const url = `${endpoint.replace(/\/$/, '')}/${encodeURIComponent(bucket)}?${qs.toString()}`;
    const res = await s3Fetch(aws, url, { method: 'GET' });
    const xml = await res.text();
    if (!res.ok) {
      const code = extractS3ErrorCode(xml);
      throw new Error(code ? `list HTTP ${res.status}: ${code}` : `list HTTP ${res.status}`);
    }
    objects.push(...parseListedObjects(xml));
    const next = parseContinuationToken(xml);
    if (!next) break;
    token = next;
  }
  return objects;
}

export async function getObjectBytes({ aws, endpoint, bucket, key }) {
  const url = `${endpoint.replace(/\/$/, '')}/${encodeURIComponent(bucket)}/${encodeKey(key)}`;
  const res = await s3Fetch(aws, url, { method: 'GET' });
  if (!res.ok) {
    const text = await res.text();
    const code = extractS3ErrorCode(text);
    throw new Error(code ? `get ${key} HTTP ${res.status}: ${code}` : `get ${key} HTTP ${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function readBucketVersioning({ aws, endpoint, bucket }) {
  const url = `${endpoint.replace(/\/$/, '')}/${encodeURIComponent(bucket)}?versioning`;
  const res = await s3Fetch(aws, url, { method: 'GET' });
  const xml = await res.text();
  return {
    httpStatus: res.status,
    status: res.ok ? parseVersioningStatus(xml) : `unreadable HTTP ${res.status}`,
    xml: res.ok ? xml : '',
  };
}

export async function readBucketLifecycle({ aws, endpoint, bucket }) {
  const url = `${endpoint.replace(/\/$/, '')}/${encodeURIComponent(bucket)}?lifecycle`;
  const res = await s3Fetch(aws, url, { method: 'GET' });
  const xml = await res.text();
  return { httpStatus: res.status, ...parseLifecyclePresent(xml, res.status) };
}

async function putObject({ aws, endpoint, bucket, key, body, contentType }) {
  const pathBucket = bucket.split('/').map(encodeURIComponent).join('/');
  const url = `${endpoint.replace(/\/$/, '')}/${pathBucket}/${encodeKey(key)}`;
  const headers = {};
  if (contentType) headers['Content-Type'] = contentType;
  const res = await aws.fetch(url, { method: 'PUT', body, headers });
  if (!res.ok) {
    const text = await res.text();
    const code = extractS3ErrorCode(text);
    return { ok: false, error: code ? `HTTP ${res.status}: ${code}` : `HTTP ${res.status}` };
  }
  return { ok: true, error: '' };
}

function renderMarkdown(result) {
  const lines = [
    '## B2 inventory and second copy (#6130)',
    '',
    `- Mode: ${result.mode}`,
    `- Source bucket name recorded: ${result.sourceBucketRecorded ? 'yes' : 'no'}`,
    `- Object count: ${result.objectCount ?? 'n/a'}`,
    `- Inventory sha256: ${result.inventorySha256 || '(none)'}`,
    `- Versioning: ${result.versioning?.status || '(unread)'}`,
    `- Lifecycle: ${result.lifecycle?.note || '(unread)'}`,
    `- Second copy destination: private R2 bucket, prefix \`${DEST_PREFIX}\``,
    `- Copy apply: ${result.apply ? 'yes' : 'no (dry run)'}`,
    `- Copy verified: ${result.copyCompare?.match ? 'yes' : result.apply ? 'no' : 'not attempted'}`,
    `- Source bucket writes: none`,
    `- Secret values stored: no`,
    '',
  ];
  if (result.copyCompare) {
    lines.push(
      `- Destination count: ${result.copyCompare.destCount}`,
      `- Missing keys: ${result.copyCompare.missing.length}`,
      `- Checksum mismatches: ${result.copyCompare.checksumMismatch.length}`,
      '',
    );
  }
  if (result.errors?.length) {
    lines.push('### Errors', '', ...result.errors.map((err) => `- ${err}`), '');
  }
  return `${lines.join('\n')}\n`;
}

export async function runSecondCopy(options = {}) {
  aliasEnv('CLOUDFLARE_ACCOUNT_ID', ['CF_ACCOUNT_ID']);
  const env = options.env || process.env;
  const now = options.now || new Date();
  const apply = isApplyConfirm(env);
  const secrets = [
    env.B2_KEY_ID,
    env.B2_APP_KEY,
    env.B2_BUCKET,
    env.R2_ACCESS_KEY_ID,
    env.R2_SECRET_ACCESS_KEY,
    env.R2_BUCKET_NAME,
    env.CLOUDFLARE_ACCOUNT_ID,
  ];
  const result = {
    ok: false,
    mode: apply ? 'apply' : 'dry-run',
    apply,
    timestamp: backupTimestamp(now),
    sourceBucketRecorded: Boolean(env.B2_BUCKET),
    objectCount: 0,
    inventorySha256: '',
    versioning: null,
    lifecycle: null,
    copyCompare: null,
    errors: [],
  };

  const missingSource = requireSourceEnv(env);
  if (missingSource.length) {
    result.errors.push(`missing source credential names: ${missingSource.join(', ')}`);
    return finish(result);
  }
  const blankSource = findBlankAfterTrim({
    B2_ENDPOINT: String(env.B2_ENDPOINT || '').trim(),
    B2_BUCKET: String(env.B2_BUCKET || '').trim(),
    B2_KEY_ID: String(env.B2_KEY_ID || '').trim(),
    B2_APP_KEY: String(env.B2_APP_KEY || '').trim(),
  });
  if (blankSource.length) {
    result.errors.push(`blank source credential names: ${blankSource.join(', ')}`);
    return finish(result);
  }
  const region = b2Region(env.B2_ENDPOINT);
  if (!region) {
    result.errors.push('B2_ENDPOINT must look like https://s3.<region>.backblazeb2.com');
    return finish(result);
  }

  const sourceAws = new AwsClient({
    accessKeyId: env.B2_KEY_ID.trim(),
    secretAccessKey: env.B2_APP_KEY.trim(),
    service: 's3',
    region,
  });
  const sourceEndpoint = env.B2_ENDPOINT.trim().replace(/\/$/, '');
  const sourceBucket = env.B2_BUCKET.trim();

  try {
    result.versioning = await readBucketVersioning({
      aws: sourceAws,
      endpoint: sourceEndpoint,
      bucket: sourceBucket,
    });
    result.lifecycle = await readBucketLifecycle({
      aws: sourceAws,
      endpoint: sourceEndpoint,
      bucket: sourceBucket,
    });
  } catch (error) {
    result.errors.push(redact(`bucket policy read: ${error.message}`, secrets));
  }

  let listed = [];
  try {
    listed = options.listAllObjects
      ? await options.listAllObjects({ aws: sourceAws, endpoint: sourceEndpoint, bucket: sourceBucket })
      : await listAllObjects({ aws: sourceAws, endpoint: sourceEndpoint, bucket: sourceBucket });
  } catch (error) {
    result.errors.push(redact(`list: ${error.message}`, secrets));
    return finish(result);
  }

  const inventory = [];
  for (const row of listed) {
    try {
      const bytes = options.getObjectBytes
        ? await options.getObjectBytes({ aws: sourceAws, endpoint: sourceEndpoint, bucket: sourceBucket, key: row.key })
        : await getObjectBytes({ aws: sourceAws, endpoint: sourceEndpoint, bucket: sourceBucket, key: row.key });
      inventory.push({
        key: row.key,
        size: bytes.length,
        listedSize: row.size,
        etag: row.etag,
        lastModified: row.lastModified,
        sha256: sha256Hex(bytes),
      });
    } catch (error) {
      result.errors.push(redact(`read ${row.key}: ${error.message}`, secrets));
    }
  }
  result.objectCount = inventory.length;
  fs.writeFileSync(INVENTORY_PATH, `${JSON.stringify({ timestamp: result.timestamp, objects: inventory }, null, 2)}\n`);
  result.inventorySha256 = sha256Hex(fs.readFileSync(INVENTORY_PATH));

  if (apply) {
    const missingDest = requireDestEnv(env);
    if (missingDest.length) {
      result.errors.push(`missing destination credential names: ${missingDest.join(', ')}`);
    } else {
      const destAws = new AwsClient({
        accessKeyId: env.R2_ACCESS_KEY_ID.trim(),
        secretAccessKey: env.R2_SECRET_ACCESS_KEY.trim(),
        service: 's3',
        region: 'auto',
      });
      const destEndpoint = `https://${env.CLOUDFLARE_ACCOUNT_ID.trim()}.r2.cloudflarestorage.com`;
      const destBucket = env.R2_BUCKET_NAME.trim();
      const copied = [];
      for (const row of inventory) {
        try {
          const bytes = options.getObjectBytes
            ? await options.getObjectBytes({
                aws: sourceAws,
                endpoint: sourceEndpoint,
                bucket: sourceBucket,
                key: row.key,
              })
            : await getObjectBytes({
                aws: sourceAws,
                endpoint: sourceEndpoint,
                bucket: sourceBucket,
                key: row.key,
              });
          const destKey = destObjectKey(result.timestamp, row.key);
          const put = await putObject({
            aws: destAws,
            endpoint: destEndpoint,
            bucket: destBucket,
            key: destKey,
            body: bytes,
          });
          if (!put.ok) result.errors.push(`copy ${row.key}: ${put.error}`);
          else copied.push({ key: row.key, sha256: sha256Hex(bytes), destKey });
        } catch (error) {
          result.errors.push(redact(`copy ${row.key}: ${error.message}`, secrets));
        }
      }
      const inventoryKey = `${DEST_PREFIX}${result.timestamp}/inventory.json`;
      const inventoryPut = await putObject({
        aws: destAws,
        endpoint: destEndpoint,
        bucket: destBucket,
        key: inventoryKey,
        body: fs.readFileSync(INVENTORY_PATH),
        contentType: 'application/json',
      });
      if (!inventoryPut.ok) result.errors.push(`inventory upload: ${inventoryPut.error}`);
      result.copyCompare = compareInventories(inventory, copied);
      if (!result.copyCompare.match) result.errors.push('second copy count or checksum mismatch');
    }
  }

  result.ok = result.errors.length === 0;
  return finish(result);
}

function finish(result) {
  fs.writeFileSync(RESULT_JSON_PATH, `${JSON.stringify(result, null, 2)}\n`);
  fs.writeFileSync(RESULT_MD_PATH, renderMarkdown(result));
  return result;
}

const isDirect = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirect) {
  runSecondCopy()
    .then((out) => {
      if (!out.ok) process.exitCode = 1;
    })
    .catch((error) => {
      fs.writeFileSync(
        RESULT_MD_PATH,
        `## B2 inventory and second copy (#6130) — FAILED\n\n${redact(error?.message || String(error), [
          process.env.B2_APP_KEY,
          process.env.R2_SECRET_ACCESS_KEY,
        ])}\n`,
      );
      process.exitCode = 1;
    });
}
