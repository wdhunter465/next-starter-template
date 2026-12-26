#!/usr/bin/env node
/**
 * sync-preview-secrets-to-pages.mjs (#6331)
 *
 * Copies repository Actions secrets named PREVIEW_<NAME> into Cloudflare Pages Preview
 * secrets named <NAME>, for an allowlist of names only. Dry run by default.
 * Never prints a value. Prints names, yes/no and lengths.
 *
 * Required env: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, plus any PREVIEW_<NAME>.
 * Optional: CLOUDFLARE_PROJECT_NAME (default next-starter-template), APPLY (true|false)
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ALLOWED_PREVIEW_SECRETS = [
  'ADMIN_EMAILS',
  'AI_REVIEW_ENABLED',
  'AI_REVIEW_ALLOW_ADMIN',
  'AI_REVIEW_TOKEN',
  'B2_READ_KEY_ID',
  'B2_READ_APP_KEY',
  'PUBLIC_B2_BASE_URL',
];

/** Live credentials that must never be copied into Preview (Development). */
export const FORBIDDEN_PREVIEW_SECRETS = [
  'GIVEBUTTER_API_KEY',
  'MAILCHANNELS_API_KEY',
  'SCHEDULED_CONTENT_ZAPIER_WEBHOOK_URL',
  'SCHEDULED_CONTENT_BRIDGE_TOKEN',
  'CHATTERBOX_BRIDGE_PROD_TOKEN',
  'B2_KEY_ID',
  'B2_APP_KEY',
  'GEHRIG_REPORT_SEARCH_API_KEY',
];

/** Pure: which allowlisted names have a non-empty PREVIEW_<NAME> value. Never returns a value. */
export function planPreviewSecrets(env, allowed = ALLOWED_PREVIEW_SECRETS) {
  const present = [];
  const missing = [];
  for (const name of allowed) {
    if (FORBIDDEN_PREVIEW_SECRETS.includes(name)) throw new Error(`${name} is forbidden in Preview`);
    const value = String(env[`PREVIEW_${name}`] ?? '').trim();
    if (value) present.push(name);
    else missing.push(name);
  }
  return { present, missing };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function getProject(base, token) {
  const r = await fetch(base, { headers: { Authorization: `Bearer ${token}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) fail(`Pages API HTTP ${r.status}`);
  return j.result;
}

const names = (cfg) => Object.keys(cfg?.env_vars ?? {}).sort();

async function main(env = process.env) {
  const token = env.CLOUDFLARE_API_TOKEN;
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const project = env.CLOUDFLARE_PROJECT_NAME || 'next-starter-template';
  const apply = String(env.APPLY || 'false').toLowerCase() === 'true';
  if (!token || !account) fail('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required');
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${encodeURIComponent(project)}`;
  const before = await getProject(base, token);
  const plan = planPreviewSecrets(env);
  const report = {
    mode: apply ? 'apply' : 'dry-run',
    project,
    production_variable_names: names(before.deployment_configs?.production),
    preview_variable_names_before: names(before.deployment_configs?.preview),
    repo_secrets_present: plan.present.map((n) => `PREVIEW_${n}`),
    repo_secrets_missing: plan.missing.map((n) => `PREVIEW_${n}`),
  };
  if (!apply) {
    console.log(JSON.stringify({ ...report, applied: false }, null, 2));
    return;
  }
  if (plan.present.length === 0) {
    console.log(JSON.stringify({ ...report, applied: false }, null, 2));
    fail('no PREVIEW_* repo secrets are present; nothing to write');
  }
  const dir = mkdtempSync(join(tmpdir(), 'lgfc-wrangler-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'lgfc-preview-secrets', private: true }));
  const install = spawnSync('npm', ['install', 'wrangler@4', '--no-fund', '--no-audit'], { cwd: dir, encoding: 'utf8' });
  if (install.status !== 0) fail('npm install wrangler failed');
  for (const name of plan.present) {
    console.log(`wrangler pages secret put ${name} --env preview …`);
    const value = String(env[`PREVIEW_${name}`]).trim();
    const res = spawnSync(
      join(dir, 'node_modules', '.bin', 'wrangler'),
      ['pages', 'secret', 'put', name, '--project-name', project, '--env', 'preview', '--cwd', dir],
      { cwd: dir, input: value, encoding: 'utf8', env: { ...env, CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } },
    );
    const scrub = (t) => String(t ?? '').split(value).join('[redacted]');
    if (res.stdout) process.stdout.write(scrub(res.stdout));
    if (res.stderr) process.stderr.write(scrub(res.stderr));
    if (res.status !== 0) fail(`wrangler put ${name} failed`);
  }
  const after = names((await getProject(base, token)).deployment_configs?.preview);
  const missingAfter = plan.present.filter((n) => !after.includes(n));
  console.log(JSON.stringify({ ...report, applied: true, keys_written: plan.present, preview_variable_names_after: after }, null, 2));
  if (missingAfter.length) fail(`read-back is missing: ${missingAfter.join(', ')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => fail(String(e?.message ?? e)));
}
