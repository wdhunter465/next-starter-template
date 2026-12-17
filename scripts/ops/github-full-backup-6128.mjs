#!/usr/bin/env node
/**
 * #6128 — full GitHub backup: mirror clone plus API export.
 *
 * Git history alone does not hold Issues, pull requests, comments, labels,
 * releases, or Actions secret/variable *names*. This script writes a mirror
 * clone, an API export, a names-only inventory, checksums, and, only when
 * `BACKUP_APPLY=confirm`, uploads that package to the private R2 backup bucket
 * through the S3-compatible API already used for D1 backups.
 *
 * The default is a dry run: it writes local files and reports what it would
 * upload. Secret *values* are never read into the export and never logged.
 * This never writes Production D1, Pages, or GitHub settings.
 *
 * Required env for upload (names only): R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
 * R2_BUCKET_NAME, CLOUDFLARE_ACCOUNT_ID (alias CF_ACCOUNT_ID).
 * GitHub API: GH_TOKEN or GITHUB_TOKEN; GITHUB_REPOSITORY.
 * Mirror clone uses Git HTTP basic auth (`x-access-token`) because bearer
 * extraHeader is rejected. Issue comments are listed per Issue/PR number
 * because `/issues/comments` stops at 30000 rows. The Actions workflow token
 * cannot list secret names; those names are an operator names-only record.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { AwsClient } from '../../functions/_lib/aws4fetch.ts';
import {
  extractS3ErrorCode,
  findBlankAfterTrim,
  redactSecrets,
} from '../ci/d1_backup_r2_phase1_preflight_3268.mjs';

export const RESULT_JSON_PATH = 'github-full-backup-6128-result.json';
export const RESULT_MD_PATH = 'github-full-backup-6128-result.md';
export const BACKUP_PREFIX = 'github-backups/';
export const WORK_DIR_NAME = 'github-backup-6128-work';
export const DEFAULT_REPO = 'wdhunter465/next-starter-template';
export const READ_ACCESS = 'Product Authority and holders of the R2 backup credentials (R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY). The bucket stays private.';

const FORBIDDEN_INVENTORY_KEYS = new Set(['value', 'secret', 'encrypted_value', 'key', 'token']);

function aliasEnv(primary, aliases) {
  if (process.env[primary]) return;
  for (const name of aliases) {
    if (process.env[name]) {
      process.env[primary] = process.env[name];
      return;
    }
  }
}

export function githubToken(env = process.env) {
  return (env.GH_TOKEN || env.GITHUB_TOKEN || '').trim();
}

export function repositoryName(env = process.env) {
  return (env.GITHUB_REPOSITORY || DEFAULT_REPO).trim() || DEFAULT_REPO;
}

export function requireUploadEnv(env = process.env) {
  return ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'CLOUDFLARE_ACCOUNT_ID'].filter(
    (name) => !env[name],
  );
}

export function isApplyConfirm(env = process.env) {
  return String(env.BACKUP_APPLY || '').trim() === 'confirm';
}

export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function sha256File(filePath) {
  return sha256Hex(fs.readFileSync(filePath));
}

export function namesOnly(items) {
  return (items || [])
    .map((item) => (typeof item === 'string' ? item : item && item.name))
    .filter((name) => typeof name === 'string' && name.length > 0)
    .sort();
}

export function stripInventoryValues(record) {
  if (Array.isArray(record)) return record.map(stripInventoryValues);
  if (!record || typeof record !== 'object') return record;
  const out = {};
  for (const [key, value] of Object.entries(record)) {
    if (FORBIDDEN_INVENTORY_KEYS.has(key.toLowerCase())) continue;
    out[key] = stripInventoryValues(value);
  }
  return out;
}

export function issuesWithoutPulls(issues) {
  return (issues || []).filter((issue) => !issue || !issue.pull_request);
}

export function backupTimestamp(now = new Date()) {
  return now.toISOString().replace(/[:.]/g, '-');
}

export function objectKey(timestamp, fileName) {
  return `${BACKUP_PREFIX}${timestamp}/${fileName}`;
}

export function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function redact(text, secrets) {
  return redactSecrets(String(text || ''), secrets.filter(Boolean));
}

const githubApiPace = { delayMs: 0 };

export function resetGithubBackupPace() {
  githubApiPace.delayMs = 0;
}

function headerValue(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  return headers[name] || headers[String(name).toLowerCase()] || '';
}

export function isGithubRateLimit(status, body) {
  const message = String(body?.message || '').toLowerCase();
  if (status === 429) return true;
  return status === 403 && message.includes('rate limit');
}

export function githubRateLimitWaitMs({
  retryAfter = '',
  remaining = '',
  reset = '',
  attempt = 0,
  nowMs = Date.now(),
} = {}) {
  const retrySeconds = Number(retryAfter);
  if (Number.isFinite(retrySeconds) && retrySeconds > 0) {
    return Math.min(Math.max(retrySeconds, 1) * 1000, 120000);
  }
  if (String(remaining) === '0') {
    const resetMs = Number(reset) * 1000;
    if (Number.isFinite(resetMs) && resetMs > nowMs) {
      return Math.min(Math.max(resetMs - nowMs, 1000), 15 * 60 * 1000);
    }
  }
  return Math.min(60000 * (Number(attempt) + 1), 120000);
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function githubApiJson(pathname, {
  token,
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
  maxRetries = 6,
} = {}) {
  const url = pathname.startsWith('http') ? pathname : `https://api.github.com${pathname}`;
  if (githubApiPace.delayMs > 0) await sleepImpl(githubApiPace.delayMs);

  let last = { ok: false, status: 0, body: null, link: '' };
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const response = await fetchImpl(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'lgfc-github-full-backup-6128',
      },
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { message: text.slice(0, 200) };
    }
    last = {
      ok: response.ok,
      status: response.status,
      body,
      link: headerValue(response.headers, 'link'),
    };
    if (last.ok || !isGithubRateLimit(last.status, last.body) || attempt === maxRetries) {
      return last;
    }
    githubApiPace.delayMs = 250;
    await sleepImpl(githubRateLimitWaitMs({
      retryAfter: headerValue(response.headers, 'retry-after'),
      remaining: headerValue(response.headers, 'x-ratelimit-remaining'),
      reset: headerValue(response.headers, 'x-ratelimit-reset'),
      attempt,
    }));
  }
  return last;
}

function nextLink(linkHeader) {
  const parts = String(linkHeader || '').split(',');
  for (const part of parts) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (match) return match[1];
  }
  return '';
}

export async function paginateGithub(pathname, { token, fetchImpl = fetch, sleepImpl, maxRetries } = {}) {
  const items = [];
  let url = pathname.includes('?')
    ? `https://api.github.com${pathname}`
    : `https://api.github.com${pathname}?per_page=100`;
  if (!pathname.includes('per_page=')) {
    url += pathname.includes('?') ? '&per_page=100' : '';
  }
  while (url) {
    const page = await githubApiJson(url, { token, fetchImpl, sleepImpl, maxRetries });
    if (!page.ok) {
      return { ok: false, status: page.status, error: page.body?.message || `HTTP ${page.status}`, items };
    }
    if (Array.isArray(page.body)) items.push(...page.body);
    else if (page.body) items.push(page.body);
    url = nextLink(page.link);
  }
  return { ok: true, status: 200, items };
}

export function gitHttpAuthHeader(token) {
  const value = String(token || '').trim();
  if (!value) return '';
  return `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${value}`, 'utf8').toString('base64')}`;
}

export function issueNumbersForComments(issues) {
  return [...new Set((issues || []).map((issue) => issue && issue.number).filter((n) => Number.isInteger(n) && n > 0))];
}

async function fetchNamedList(pathname, key, { token, fetchImpl, sleepImpl, maxRetries }) {
  const listed = await paginateGithub(`${pathname}?per_page=100`, { token, fetchImpl, sleepImpl, maxRetries });
  if (!listed.ok) {
    return { ok: false, status: listed.status, error: listed.error || `HTTP ${listed.status}`, names: [] };
  }
  const names = [];
  for (const page of listed.items) {
    const list = page?.[key] || (Array.isArray(page) ? page : []);
    names.push(...namesOnly(list));
  }
  return { ok: true, status: 200, names: [...new Set(names)].sort(), count: names.length };
}

export async function exportIssueCommentsByNumber({
  repo,
  token,
  issues,
  fetchImpl = fetch,
  sleepImpl,
  maxRetries,
} = {}) {
  const items = [];
  const errors = [];
  for (const number of issueNumbersForComments(issues)) {
    const page = await paginateGithub(`/repos/${repo}/issues/${number}/comments`, {
      token,
      fetchImpl,
      sleepImpl,
      maxRetries,
    });
    if (!page.ok) {
      errors.push(`issue ${number} comments: ${page.error}`);
      continue;
    }
    items.push(...page.items);
  }
  return { ok: errors.length === 0, status: errors.length ? 0 : 200, error: errors[0] || '', exportErrors: errors, items };
}

export async function exportGithubApi({ repo, token, fetchImpl = fetch, sleepImpl, maxRetries } = {}) {
  resetGithubBackupPace();
  const ownerRepo = repo;
  const apiOpts = { token, fetchImpl, sleepImpl, maxRetries };
  const issues = await paginateGithub(`/repos/${ownerRepo}/issues?state=all`, apiOpts);
  const pulls = await paginateGithub(`/repos/${ownerRepo}/pulls?state=all`, apiOpts);
  const labels = await paginateGithub(`/repos/${ownerRepo}/labels`, apiOpts);
  const milestones = await paginateGithub(`/repos/${ownerRepo}/milestones?state=all`, apiOpts);
  const releases = await paginateGithub(`/repos/${ownerRepo}/releases`, apiOpts);
  const issueComments = issues.ok
    ? await exportIssueCommentsByNumber({ repo: ownerRepo, issues: issues.items, ...apiOpts })
    : { ok: false, error: issues.error || 'issues export failed', items: [], exportErrors: [issues.error || 'issues export failed'] };
  const reviewComments = await paginateGithub(`/repos/${ownerRepo}/pulls/comments`, apiOpts);
  const secrets = await fetchNamedList(`/repos/${ownerRepo}/actions/secrets`, 'secrets', apiOpts);
  const variables = await fetchNamedList(`/repos/${ownerRepo}/actions/variables`, 'variables', apiOpts);
  const protection = await githubApiJson(`/repos/${ownerRepo}/branches/main/protection`, apiOpts);
  const mainRef = await githubApiJson(`/repos/${ownerRepo}/git/ref/heads/main`, apiOpts);

  const secretInventory = stripInventoryValues({
    names: secrets.ok ? secrets.names : [],
    namesOnly: true,
    error: secrets.ok ? '' : secrets.error,
  });
  const variableInventory = stripInventoryValues({
    names: variables.ok ? variables.names : [],
    namesOnly: true,
    error: variables.ok ? '' : variables.error,
  });

  const exportErrors = [
    issues, pulls, labels, milestones, releases, reviewComments,
  ]
    .filter((part) => !part.ok)
    .map((part) => part.error);
  if (!issueComments.ok) exportErrors.push(...(issueComments.exportErrors || [issueComments.error || 'issue comments export failed']));

  return {
    ok: issues.ok && pulls.ok && labels.ok && milestones.ok && releases.ok && issueComments.ok && reviewComments.ok,
    limitations: [
      secrets.ok ? '' : `secret names: ${secrets.error || 'unreadable'}`,
      variables.ok ? '' : `variable names: ${variables.error || 'unreadable'}`,
    ].filter(Boolean),
    exportErrors,
    files: {
      'issues.json': issuesWithoutPulls(issues.items),
      'issue-comments.json': issueComments.items,
      'pulls.json': pulls.items,
      'pull-review-comments.json': reviewComments.items,
      'labels.json': labels.items,
      'milestones.json': milestones.items,
      'releases.json': releases.items,
      'secret-names.json': secretInventory,
      'variable-names.json': variableInventory,
      'branch-protection.json': {
        readable: protection.ok,
        status: protection.status,
        error: protection.ok ? '' : protection.body?.message || `HTTP ${protection.status}`,
        protection: protection.ok ? stripInventoryValues(protection.body) : null,
      },
    },
    productionHeadSha: mainRef.ok ? mainRef.body?.object?.sha || '' : '',
    productionHeadError: mainRef.ok ? '' : mainRef.body?.message || `HTTP ${mainRef.status}`,
    counts: {
      issues: issuesWithoutPulls(issues.items).length,
      issueComments: issueComments.items.length,
      pulls: pulls.items.length,
      reviewComments: reviewComments.items.length,
      labels: labels.items.length,
      milestones: milestones.items.length,
      releases: releases.items.length,
      secretNames: secretInventory.names.length,
      variableNames: variableInventory.names.length,
    },
  };
}

function runGit(args, { cwd, env, redactSecretsList } = {}) {
  const result = spawnSync('git', args, {
    cwd,
    env: env || process.env,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  return {
    status: result.status,
    stdout: redact(result.stdout, redactSecretsList || []),
    stderr: redact(result.stderr, redactSecretsList || []),
    error: result.error ? redact(result.error.message, redactSecretsList || []) : '',
  };
}

export function cloneMirror({ destDir, repo, token, secretsToRedact }) {
  fs.rmSync(destDir, { recursive: true, force: true });
  const cloneUrl = `https://github.com/${repo}.git`;
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const args = ['clone', '--mirror', cloneUrl, destDir];
  if (token) {
    args.unshift('-c', `http.extraHeader=${gitHttpAuthHeader(token)}`);
  }
  const cloned = runGit(args, { env, redactSecretsList: secretsToRedact });
  if (cloned.status !== 0) {
    return { ok: false, error: cloned.stderr || cloned.error || `git clone --mirror exit ${cloned.status}` };
  }
  const head = runGit(['rev-parse', 'HEAD'], { cwd: destDir, redactSecretsList: secretsToRedact });
  return {
    ok: head.status === 0,
    headSha: head.status === 0 ? head.stdout.trim() : '',
    error: head.status === 0 ? '' : head.stderr || 'rev-parse HEAD failed',
  };
}

export function tarDirectory(sourceDir, archivePath) {
  const result = spawnSync('tar', ['-czf', archivePath, '-C', path.dirname(sourceDir), path.basename(sourceDir)], {
    encoding: 'utf8',
    maxBuffer: 5 * 1024 * 1024,
  });
  return {
    ok: result.status === 0 && fs.existsSync(archivePath),
    error: result.status === 0 ? '' : (result.stderr || result.error?.message || `tar exit ${result.status}`),
  };
}

export function restoreCheck({ mirrorDir, expectedSha, tmpRoot }) {
  const cloneDir = path.join(tmpRoot, 'restore-clone');
  fs.rmSync(cloneDir, { recursive: true, force: true });
  const cloned = runGit(['clone', mirrorDir, cloneDir]);
  if (cloned.status !== 0) {
    return { ok: false, cloneOk: false, headSha: '', matchesProduction: false, error: cloned.stderr || 'clone from mirror failed' };
  }
  const head = runGit(['rev-parse', 'HEAD'], { cwd: cloneDir });
  const headSha = head.status === 0 ? head.stdout.trim() : '';
  fs.rmSync(cloneDir, { recursive: true, force: true });
  return {
    ok: Boolean(headSha) && (!expectedSha || headSha === expectedSha),
    cloneOk: true,
    headSha,
    matchesProduction: Boolean(expectedSha) && headSha === expectedSha,
    error: headSha ? (expectedSha && headSha !== expectedSha ? 'mirror HEAD does not match Production main' : '') : 'rev-parse failed',
  };
}

async function putObject({ aws, endpoint, bucketName, key, body }) {
  const pathBucket = bucketName.split('/').map(encodeURIComponent).join('/');
  const url = `${endpoint}/${pathBucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const putRes = await aws.fetch(url, { method: 'PUT', body });
  if (!putRes.ok) {
    const text = await putRes.text();
    const code = extractS3ErrorCode(text);
    return { ok: false, error: code ? `HTTP ${putRes.status}: ${code}` : `HTTP ${putRes.status}` };
  }
  return { ok: true, error: '' };
}

export function collectPackageFiles(workDir, extraFiles = []) {
  const files = [];
  for (const name of extraFiles) {
    const full = path.join(workDir, name);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) files.push({ name, path: full, size: fs.statSync(full).size, sha256: sha256File(full) });
  }
  return files;
}

function renderMarkdown(result) {
  const lines = [
    `## GitHub full backup (#6128)`,
    '',
    `- Mode: ${result.mode}`,
    `- Repository: ${result.repository}`,
    `- Production main SHA: ${result.productionHeadSha || '(unreadable)'}`,
    `- Mirror HEAD: ${result.mirrorHeadSha || '(none)'}`,
    `- Restore clone HEAD matches Production: ${result.restoreCheck?.matchesProduction ? 'yes' : 'no'}`,
    `- Restore clone ok: ${result.restoreCheck?.cloneOk ? 'yes' : 'no'}`,
    `- Package size bytes: ${result.packageSizeBytes ?? 'n/a'}`,
    `- Apply upload: ${result.apply ? 'yes' : 'no (dry run)'}`,
    `- Upload ok: ${result.uploadOk ? 'yes' : result.apply ? 'no' : 'not attempted'}`,
    `- Off-GitHub location: private R2 bucket, prefix \`${BACKUP_PREFIX}\``,
    `- Who can read: ${READ_ACCESS}`,
    `- Secret values stored: no`,
    '',
    '### Counts',
    '',
    ...Object.entries(result.counts || {}).map(([k, v]) => `- ${k}: ${v}`),
    '',
    '### Files',
    '',
    ...(result.files || []).map((file) => `- \`${file.name}\` size=${file.size} sha256=${file.sha256}`),
    '',
    '### Secret and variable names',
    '',
    `- Secrets: ${(result.secretNames || []).join(', ') || '(none or unreadable)'}`,
    `- Variables: ${(result.variableNames || []).join(', ') || '(none or unreadable)'}`,
    '',
  ];
  if (result.limitations?.length) {
    lines.push('### Limitations', '', ...result.limitations.map((item) => `- ${item}`), '');
  }
  if (result.errors?.length) {
    lines.push('### Errors', '', ...result.errors.map((err) => `- ${err}`), '');
  }
  return `${lines.join('\n')}\n`;
}

export async function runBackup(options = {}) {
  aliasEnv('CLOUDFLARE_ACCOUNT_ID', ['CF_ACCOUNT_ID']);
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const now = options.now || new Date();
  const repo = repositoryName(env);
  const token = githubToken(env);
  const apply = isApplyConfirm(env);
  const secretsToRedact = [
    token,
    env.R2_ACCESS_KEY_ID,
    env.R2_SECRET_ACCESS_KEY,
    env.R2_BUCKET_NAME,
    env.CLOUDFLARE_ACCOUNT_ID,
  ];
  const result = {
    ok: false,
    mode: apply ? 'apply' : 'dry-run',
    apply,
    repository: repo,
    timestamp: backupTimestamp(now),
    productionHeadSha: '',
    mirrorHeadSha: '',
    restoreCheck: null,
    counts: {},
    files: [],
    packageSizeBytes: 0,
    secretNames: [],
    variableNames: [],
    uploadOk: false,
    uploadedKeys: [],
    location: { store: 'cloudflare-r2', prefix: BACKUP_PREFIX, readAccess: READ_ACCESS },
    errors: [],
    limitations: [],
  };

  if (!token) {
    result.errors.push('GH_TOKEN or GITHUB_TOKEN is required (value never logged).');
    return finish(result);
  }

  const workDir = options.workDir || path.join(process.cwd(), WORK_DIR_NAME);
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });

  const skipMirror = String(env.SKIP_MIRROR || '') === '1' || options.skipMirror;
  const mirrorDir = path.join(workDir, `${repo.split('/')[1] || 'repo'}.git`);
  if (!skipMirror) {
    const mirror = options.cloneMirror
      ? options.cloneMirror({ destDir: mirrorDir, repo, token, secretsToRedact })
      : cloneMirror({ destDir: mirrorDir, repo, token, secretsToRedact });
    if (!mirror.ok) result.errors.push(`mirror: ${mirror.error}`);
    result.mirrorHeadSha = mirror.headSha || '';
  }

  const api = options.exportGithubApi
    ? await options.exportGithubApi({ repo, token, fetchImpl })
    : await exportGithubApi({ repo, token, fetchImpl });
  result.productionHeadSha = api.productionHeadSha || '';
  result.counts = api.counts || {};
  result.secretNames = api.files?.['secret-names.json']?.names || [];
  result.variableNames = api.files?.['variable-names.json']?.names || [];
  if (!api.ok) result.errors.push(...(api.exportErrors || ['API export failed']));
  result.limitations = api.limitations || [];
  if (api.productionHeadError) result.errors.push(`production HEAD: ${api.productionHeadError}`);

  for (const [name, value] of Object.entries(api.files || {})) {
    writeJson(path.join(workDir, name), value);
  }

  const extra = [];
  if (!skipMirror && fs.existsSync(mirrorDir)) {
    const archiveName = 'mirror.tar.gz';
    const tarred = tarDirectory(mirrorDir, path.join(workDir, archiveName));
    if (!tarred.ok) result.errors.push(`tar: ${tarred.error}`);
    else extra.push(archiveName);
    result.restoreCheck = restoreCheck({
      mirrorDir,
      expectedSha: result.productionHeadSha,
      tmpRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'github-backup-6128-restore-')),
    });
    if (!result.restoreCheck.cloneOk) result.errors.push(`restore clone: ${result.restoreCheck.error}`);
    else if (result.productionHeadSha && !result.restoreCheck.matchesProduction) {
      result.errors.push(result.restoreCheck.error || 'restore HEAD mismatch');
    }
  }

  extra.push(
    'issues.json',
    'issue-comments.json',
    'pulls.json',
    'pull-review-comments.json',
    'labels.json',
    'milestones.json',
    'releases.json',
    'secret-names.json',
    'variable-names.json',
    'branch-protection.json',
  );
  const manifest = {
    repository: repo,
    timestamp: result.timestamp,
    productionHeadSha: result.productionHeadSha,
    mirrorHeadSha: result.mirrorHeadSha,
    restoreCheck: result.restoreCheck,
    counts: result.counts,
    namesOnly: true,
  };
  writeJson(path.join(workDir, 'manifest.json'), manifest);
  extra.push('manifest.json');

  result.files = collectPackageFiles(workDir, extra);
  result.packageSizeBytes = result.files.reduce((sum, file) => sum + file.size, 0);
  writeJson(path.join(workDir, 'checksums.json'), Object.fromEntries(result.files.map((file) => [file.name, file.sha256])));
  result.files = collectPackageFiles(workDir, [...extra, 'checksums.json']);
  result.packageSizeBytes = result.files.reduce((sum, file) => sum + file.size, 0);

  if (apply) {
    const missing = requireUploadEnv(env);
    if (missing.length) {
      result.errors.push(`missing upload credential names: ${missing.join(', ')}`);
    } else {
      const blank = findBlankAfterTrim({
        R2_ACCESS_KEY_ID: env.R2_ACCESS_KEY_ID,
        R2_SECRET_ACCESS_KEY: env.R2_SECRET_ACCESS_KEY,
        R2_BUCKET_NAME: env.R2_BUCKET_NAME,
        CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID,
      });
      if (blank.length) {
        result.errors.push(`blank upload credential names: ${blank.join(', ')}`);
      } else {
        const aws = new AwsClient({
          accessKeyId: env.R2_ACCESS_KEY_ID.trim(),
          secretAccessKey: env.R2_SECRET_ACCESS_KEY.trim(),
          service: 's3',
          region: 'auto',
        });
        const endpoint = `https://${env.CLOUDFLARE_ACCOUNT_ID.trim()}.r2.cloudflarestorage.com`;
        let allOk = true;
        for (const file of result.files) {
          const key = objectKey(result.timestamp, file.name);
          const body = fs.readFileSync(file.path);
          const put = await putObject({
            aws,
            endpoint,
            bucketName: env.R2_BUCKET_NAME.trim(),
            key,
            body,
          });
          if (!put.ok) {
            allOk = false;
            result.errors.push(`upload ${file.name}: ${put.error}`);
          } else {
            result.uploadedKeys.push(key);
          }
        }
        result.uploadOk = allOk && result.uploadedKeys.length === result.files.length;
      }
    }
  }

  result.ok = result.errors.length === 0 && (!apply || result.uploadOk);
  return finish(result);
}

function finish(result) {
  fs.writeFileSync(RESULT_JSON_PATH, `${JSON.stringify(result, null, 2)}\n`);
  fs.writeFileSync(RESULT_MD_PATH, renderMarkdown(result));
  return result;
}

const isDirect = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirect) {
  runBackup()
    .then((result) => {
      if (!result.ok) process.exitCode = 1;
    })
    .catch((error) => {
      const message = redact(error?.message || String(error), [
        githubToken(),
        process.env.R2_ACCESS_KEY_ID,
        process.env.R2_SECRET_ACCESS_KEY,
      ]);
      fs.writeFileSync(RESULT_MD_PATH, `## GitHub full backup (#6128) — FAILED\n\n${message}\n`);
      process.exitCode = 1;
    });
}
