#!/usr/bin/env node
/**
 * #6131 — read-only Cloudflare configuration export and secrets inventory.
 *
 * Reads Pages project settings and binding names, the last Production
 * deployment id and commit, DNS records, Workers and routes, cache/redirect
 * rulesets, and email routing. Secret values are stripped. The default is a
 * dry run that writes local files. Upload to the private R2 backup bucket
 * happens only when EXPORT_APPLY=confirm.
 *
 * This never writes Pages, DNS, Workers, or D1.
 *
 * Required env (names only): CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID.
 * Optional: CLOUDFLARE_PROJECT_NAME (default next-starter-template),
 * CLOUDFLARE_ZONE_NAME (default lougehrigfanclub.com).
 * Upload also needs R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { AwsClient } from '../../functions/_lib/aws4fetch.ts';
import { extractS3ErrorCode, redactSecrets } from '../ci/d1_backup_r2_phase1_preflight_3268.mjs';

export const RESULT_JSON_PATH = 'cloudflare-config-export-6131-result.json';
export const RESULT_MD_PATH = 'cloudflare-config-export-6131-result.md';
export const EXPORT_PATH = 'cloudflare-config-export-6131.json';
export const DEST_PREFIX = 'cloudflare-config/';
export const DEFAULT_PROJECT = 'next-starter-template';
export const DEFAULT_ZONE = 'lougehrigfanclub.com';

const SECRET_VALUE_KEYS = new Set([
  'value',
  'secret',
  'token',
  'password',
  'api_key',
  'apikey',
  'authorization',
]);

function aliasEnv(primary, aliases) {
  if (process.env[primary]) return;
  for (const name of aliases) {
    if (process.env[name]) {
      process.env[primary] = process.env[name];
      return;
    }
  }
}

export function requireExportEnv(env = process.env) {
  return ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'].filter((name) => !env[name]);
}

export function requireUploadEnv(env = process.env) {
  return ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'CLOUDFLARE_ACCOUNT_ID'].filter(
    (name) => !env[name],
  );
}

export function isApplyConfirm(env = process.env) {
  return String(env.EXPORT_APPLY || '').trim() === 'confirm';
}

export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function backupTimestamp(now = new Date()) {
  return now.toISOString().replace(/[:.]/g, '-');
}

export function stripSecretValues(record) {
  if (Array.isArray(record)) return record.map(stripSecretValues);
  if (!record || typeof record !== 'object') return record;
  const out = {};
  for (const [key, value] of Object.entries(record)) {
    const lower = key.toLowerCase();
    if (SECRET_VALUE_KEYS.has(lower) && typeof value === 'string') {
      out[key] = { present: value.length > 0, redacted: true };
      continue;
    }
    if (lower === 'env_vars' && value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = Object.fromEntries(
        Object.entries(value).map(([name, spec]) => [
          name,
          {
            type: spec?.type || 'unknown',
            present: spec?.value != null && spec.value !== '',
          },
        ]),
      );
      continue;
    }
    out[key] = stripSecretValues(value);
  }
  return out;
}

export function bindingNames(project) {
  const configs = project?.deployment_configs || {};
  const names = { production: [], preview: [] };
  for (const envName of ['production', 'preview']) {
    const cfg = configs[envName] || {};
    const collect = [];
    for (const group of ['d1_databases', 'kv_namespaces', 'r2_buckets', 'durable_object_namespaces', 'services']) {
      const block = cfg[group];
      if (block && typeof block === 'object') collect.push(...Object.keys(block));
    }
    if (cfg.env_vars && typeof cfg.env_vars === 'object') collect.push(...Object.keys(cfg.env_vars));
    names[envName] = [...new Set(collect)].sort();
  }
  return names;
}

export function secretsInventory({ githubSecretNames = [], pagesBindingNames = [], pagesSecretNames = [] }) {
  const rows = [];
  for (const name of githubSecretNames) {
    rows.push({
      name,
      heldAt: 'GitHub Actions repository secrets',
      recoverySource: 'GitHub Settings → Secrets and variables → Actions; re-enter from Product Authority store if the GitHub value is lost',
    });
  }
  for (const name of pagesSecretNames) {
    rows.push({
      name,
      heldAt: 'Cloudflare Pages secrets',
      recoverySource: 'Cloudflare Pages dashboard secret store; rotate from Product Authority if the dashboard value is lost',
    });
  }
  for (const name of pagesBindingNames) {
    if (pagesSecretNames.includes(name) || githubSecretNames.includes(name)) continue;
    rows.push({
      name,
      heldAt: 'Cloudflare Pages binding or plaintext env name',
      recoverySource: 'Cloudflare Pages project settings; names only in this inventory',
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.heldAt.localeCompare(b.heldAt));
  return rows;
}

async function cfGet(pathname, { token, fetchImpl = fetch }) {
  const url = pathname.startsWith('http') ? pathname : `https://api.cloudflare.com/client/v4${pathname}`;
  const response = await fetchImpl(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'User-Agent': 'lgfc-cloudflare-config-export-6131',
    },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { success: false, errors: [{ message: 'non-json response' }] };
  }
  return {
    ok: response.ok && body?.success !== false,
    status: response.status,
    result: body?.result ?? null,
    error: body?.errors?.[0]?.message || (response.ok ? '' : `HTTP ${response.status}`),
  };
}

export async function exportCloudflareConfig({ env = process.env, fetchImpl = fetch } = {}) {
  aliasEnv('CLOUDFLARE_ACCOUNT_ID', ['CF_ACCOUNT_ID']);
  aliasEnv('CLOUDFLARE_API_TOKEN', ['CF_API_TOKEN']);
  const token = String(env.CLOUDFLARE_API_TOKEN || '').trim();
  const accountId = String(env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const projectName = String(env.CLOUDFLARE_PROJECT_NAME || DEFAULT_PROJECT).trim() || DEFAULT_PROJECT;
  const zoneName = String(env.CLOUDFLARE_ZONE_NAME || DEFAULT_ZONE).trim() || DEFAULT_ZONE;
  const errors = [];
  const unread = [];

  const project = await cfGet(`/accounts/${accountId}/pages/projects/${projectName}`, { token, fetchImpl });
  if (!project.ok) errors.push(`pages project: ${project.error}`);

  const deployments = await cfGet(
    `/accounts/${accountId}/pages/projects/${projectName}/deployments?per_page=20`,
    { token, fetchImpl },
  );
  if (!deployments.ok) unread.push(`pages deployments: ${deployments.error}`);
  const deploymentList = Array.isArray(deployments.result) ? deployments.result : [];
  const productionDeploy = deploymentList.find((row) => row.environment === 'production') || deploymentList[0] || null;

  const zones = await cfGet(`/zones?name=${encodeURIComponent(zoneName)}`, { token, fetchImpl });
  if (!zones.ok) unread.push(`zones: ${zones.error}`);
  const zone = Array.isArray(zones.result) ? zones.result[0] : null;
  const zoneId = zone?.id || '';

  async function optional(label, pathname) {
    if (!pathname) {
      unread.push(`${label}: zone id missing`);
      return null;
    }
    const got = await cfGet(pathname, { token, fetchImpl });
    if (!got.ok) {
      unread.push(`${label}: ${got.error}`);
      return { readable: false, error: got.error, status: got.status };
    }
    return stripSecretValues(got.result);
  }

  const dns = zoneId ? await optional('dns records', `/zones/${zoneId}/dns_records?per_page=100`) : null;
  const workers = await optional('workers', `/accounts/${accountId}/workers/scripts`);
  const workerRoutes = zoneId ? await optional('worker routes', `/zones/${zoneId}/workers/routes`) : null;
  const rulesets = zoneId ? await optional('rulesets', `/zones/${zoneId}/rulesets`) : null;
  const emailRouting = zoneId ? await optional('email routing', `/zones/${zoneId}/email/routing`) : null;

  const pagesSecretNames = [];
  const strippedProject = project.ok ? stripSecretValues(project.result) : null;
  const bindings = project.ok ? bindingNames(project.result) : { production: [], preview: [] };
  for (const envName of ['production', 'preview']) {
    const envVars = project.result?.deployment_configs?.[envName]?.env_vars || {};
    for (const [name, spec] of Object.entries(envVars)) {
      if (spec?.type === 'secret_text' || spec?.type === 'secret') pagesSecretNames.push(name);
    }
  }

  const exportDoc = {
    generatedAt: new Date().toISOString(),
    namesOnlySecrets: true,
    projectName,
    zoneName,
    zoneId: zoneId || null,
    pagesProject: strippedProject,
    bindingNames: bindings,
    lastProductionDeployment: productionDeploy
      ? {
          id: productionDeploy.id,
          environment: productionDeploy.environment,
          url: productionDeploy.url,
          created_on: productionDeploy.created_on,
          commit:
            productionDeploy.deployment_trigger?.metadata?.commit_hash ||
            productionDeploy.source?.config?.commit_hash ||
            null,
        }
      : null,
    dnsRecords: dns,
    workers,
    workerRoutes,
    rulesets,
    emailRouting,
    unread,
  };

  return { ok: errors.length === 0 && project.ok, errors, unread, exportDoc, pagesSecretNames, bindings };
}

async function putObject({ aws, endpoint, bucket, key, body }) {
  const pathBucket = bucket.split('/').map(encodeURIComponent).join('/');
  const url = `${endpoint}/${pathBucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const res = await aws.fetch(url, { method: 'PUT', body, headers: { 'Content-Type': 'application/json' } });
  if (!res.ok) {
    const text = await res.text();
    const code = extractS3ErrorCode(text);
    return { ok: false, error: code ? `HTTP ${res.status}: ${code}` : `HTTP ${res.status}` };
  }
  return { ok: true, error: '' };
}

function renderMarkdown(result) {
  const lines = [
    '## Cloudflare configuration export (#6131)',
    '',
    `- Mode: ${result.mode}`,
    `- Project: ${result.projectName}`,
    `- Zone: ${result.zoneName}`,
    `- Last Production deployment id: ${result.lastProductionDeploymentId || '(unread)'}`,
    `- Last Production commit: ${result.lastProductionCommit || '(unread)'}`,
    `- Export sha256: ${result.exportSha256 || '(none)'}`,
    `- Secrets inventory rows: ${result.inventoryCount ?? 0}`,
    `- Upload apply: ${result.apply ? 'yes' : 'no (dry run)'}`,
    `- Upload ok: ${result.uploadOk ? 'yes' : result.apply ? 'no' : 'not attempted'}`,
    `- Secret values stored: no`,
    `- Production writes: none`,
    '',
  ];
  if (result.unread?.length) {
    lines.push('### Unreadable with this token', '', ...result.unread.map((row) => `- ${row}`), '');
  }
  if (result.errors?.length) {
    lines.push('### Errors', '', ...result.errors.map((err) => `- ${err}`), '');
  }
  lines.push(
    'Rollback order is written by Claude Code after the first export. This file does not close #6131.',
    '',
  );
  return `${lines.join('\n')}\n`;
}

export async function runExport(options = {}) {
  aliasEnv('CLOUDFLARE_ACCOUNT_ID', ['CF_ACCOUNT_ID']);
  aliasEnv('CLOUDFLARE_API_TOKEN', ['CF_API_TOKEN']);
  const env = options.env || process.env;
  const apply = isApplyConfirm(env);
  const now = options.now || new Date();
  const result = {
    ok: false,
    mode: apply ? 'apply' : 'dry-run',
    apply,
    timestamp: backupTimestamp(now),
    projectName: String(env.CLOUDFLARE_PROJECT_NAME || DEFAULT_PROJECT),
    zoneName: String(env.CLOUDFLARE_ZONE_NAME || DEFAULT_ZONE),
    lastProductionDeploymentId: '',
    lastProductionCommit: '',
    exportSha256: '',
    inventoryCount: 0,
    uploadOk: false,
    unread: [],
    errors: [],
  };

  const missing = requireExportEnv(env);
  if (missing.length) {
    result.errors.push(`missing credential names: ${missing.join(', ')}`);
    fs.writeFileSync(RESULT_JSON_PATH, `${JSON.stringify(result, null, 2)}\n`);
    fs.writeFileSync(RESULT_MD_PATH, renderMarkdown(result));
    return result;
  }

  const exported = options.exportCloudflareConfig
    ? await options.exportCloudflareConfig({ env, fetchImpl: options.fetchImpl || fetch })
    : await exportCloudflareConfig({ env, fetchImpl: options.fetchImpl || fetch });
  result.errors.push(...exported.errors);
  result.unread = exported.unread || [];
  result.lastProductionDeploymentId = exported.exportDoc?.lastProductionDeployment?.id || '';
  result.lastProductionCommit = exported.exportDoc?.lastProductionDeployment?.commit || '';

  const githubSecretNames = Array.isArray(options.githubSecretNames) ? options.githubSecretNames : [];
  const inventory = secretsInventory({
    githubSecretNames,
    pagesBindingNames: [...(exported.bindings?.production || []), ...(exported.bindings?.preview || [])],
    pagesSecretNames: exported.pagesSecretNames || [],
  });
  result.inventoryCount = inventory.length;

  const packageDoc = {
    ...exported.exportDoc,
    secretsInventory: inventory,
  };
  fs.writeFileSync(EXPORT_PATH, `${JSON.stringify(packageDoc, null, 2)}\n`);
  result.exportSha256 = sha256Hex(fs.readFileSync(EXPORT_PATH));

  if (apply) {
    const missingUpload = requireUploadEnv(env);
    if (missingUpload.length) {
      result.errors.push(`missing upload credential names: ${missingUpload.join(', ')}`);
    } else {
      const aws = new AwsClient({
        accessKeyId: env.R2_ACCESS_KEY_ID.trim(),
        secretAccessKey: env.R2_SECRET_ACCESS_KEY.trim(),
        service: 's3',
        region: 'auto',
      });
      const endpoint = `https://${env.CLOUDFLARE_ACCOUNT_ID.trim()}.r2.cloudflarestorage.com`;
      const key = `${DEST_PREFIX}${result.timestamp}/cloudflare-config-export-6131.json`;
      const put = await putObject({
        aws,
        endpoint,
        bucket: env.R2_BUCKET_NAME.trim(),
        key,
        body: fs.readFileSync(EXPORT_PATH),
      });
      result.uploadOk = put.ok;
      if (!put.ok) result.errors.push(`upload: ${put.error}`);
    }
  }

  result.ok = result.errors.length === 0 && exported.ok && (!apply || result.uploadOk);
  fs.writeFileSync(RESULT_JSON_PATH, `${JSON.stringify({ ...result, inventory }, null, 2)}\n`);
  fs.writeFileSync(RESULT_MD_PATH, renderMarkdown(result));
  return result;
}

const isDirect = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isDirect) {
  const githubSecretNames = String(process.env.GITHUB_SECRET_NAMES || '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  runExport({ githubSecretNames })
    .then((out) => {
      if (!out.ok) process.exitCode = 1;
    })
    .catch((error) => {
      const message = redactSecrets(error?.message || String(error), [
        process.env.CLOUDFLARE_API_TOKEN,
        process.env.R2_SECRET_ACCESS_KEY,
      ]);
      fs.writeFileSync(RESULT_MD_PATH, `## Cloudflare configuration export (#6131) — FAILED\n\n${message}\n`);
      process.exitCode = 1;
    });
}
