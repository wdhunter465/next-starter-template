#!/usr/bin/env node
/**
 * sync-givebutter-secrets-to-pages.mjs (#4430, #4432)
 *
 * GitHub to Givebutter, and GitHub to Cloudflare. No agent is in this path.
 *
 * Step 1 (always): proves the Givebutter API key (GitHub Actions secret API_GIVEBUTTER, passed in
 * as GIVEBUTTER_API_KEY) works, with ONE read-only call: GET /v1/campaigns/{id}. It prints only
 * the HTTP status and the campaign title, status, goal and raised totals. It never prints the key
 * or any donor field.
 * Step 2 (APPLY=true only): copies GIVEBUTTER_API_KEY and GIVEBUTTER_CAMPAIGN_ID into Cloudflare
 * Pages secrets (additive `wrangler pages secret put`), so /api/admin/givebutter-snapshot can
 * read the campaign. Refuses to write when Givebutter did not answer 200.
 *
 * Required env: GIVEBUTTER_API_KEY, GIVEBUTTER_CAMPAIGN_ID (numeric)
 * For apply or the Pages read: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
 * Optional: CLOUDFLARE_PROJECT_NAME (default next-starter-template),
 *   GIVEBUTTER_TARGET_ENV (production|preview, default production), APPLY (true|false)
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const GIVEBUTTER_CAMPAIGN_URL = 'https://api.givebutter.com/v1/campaigns/';

/** Facts about the two values, and reasons an apply must be refused. Never echoes the key. */
export function checkGivebutterValues({ apiKey, campaignId }) {
  const key = String(apiKey ?? '').trim();
  const id = String(campaignId ?? '').trim();
  const refusals = [];
  if (!key) refusals.push('GIVEBUTTER_API_KEY is empty');
  if (!/^[0-9]+$/.test(id)) refusals.push('GIVEBUTTER_CAMPAIGN_ID must be the numeric campaign id (not the short code)');
  return {
    facts: { api_key_present: key.length > 0, api_key_length: key.length, campaign_id_numeric: /^[0-9]+$/.test(id) },
    refusals,
    apiKey: key,
    campaignId: id,
  };
}

/** Reduces a Givebutter campaign response to the five aggregate fields this check may print. */
export function summarizeCampaign(body) {
  const c = body && typeof body === 'object' ? (body.data && typeof body.data === 'object' ? body.data : body) : {};
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  return {
    title: typeof c.title === 'string' ? c.title : null,
    status: typeof c.status === 'string' ? c.status : null,
    goal: num(c.goal),
    raised: num(c.raised),
  };
}

/** One read-only GET. Returns { status, summary }; the key and the body are never returned raw. */
export async function checkGivebutterKey({ apiKey, campaignId, fetchImpl = fetch }) {
  let res;
  try {
    res = await fetchImpl(`${GIVEBUTTER_CAMPAIGN_URL}${encodeURIComponent(campaignId)}`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    });
  } catch {
    return { status: 0, summary: null };
  }
  let summary = null;
  if (res.ok) {
    try {
      summary = summarizeCampaign(await res.json());
    } catch {
      summary = null;
    }
  }
  return { status: res.status, summary };
}

function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

function curlJson(args) {
  try {
    return JSON.parse(execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 1024 * 1024 * 32 }) || '{}');
  } catch (error) {
    return { success: false, errors: [{ message: String(error.message).split('\n')[0] }] };
  }
}

export async function main(env = process.env, fetchImpl = fetch) {
  const project = env.CLOUDFLARE_PROJECT_NAME || 'next-starter-template';
  const targetEnv = String(env.GIVEBUTTER_TARGET_ENV || 'production').toLowerCase();
  const apply = String(env.APPLY || 'false').toLowerCase() === 'true';
  if (targetEnv !== 'production' && targetEnv !== 'preview') fail('GIVEBUTTER_TARGET_ENV must be production or preview');

  const check = checkGivebutterValues({ apiKey: env.GIVEBUTTER_API_KEY, campaignId: env.GIVEBUTTER_CAMPAIGN_ID });
  const refusals = [...check.refusals];

  let givebutter = { status: null, summary: null };
  if (refusals.length === 0) {
    givebutter = await checkGivebutterKey({ apiKey: check.apiKey, campaignId: check.campaignId, fetchImpl });
    if (givebutter.status !== 200) refusals.push(`Givebutter answered HTTP ${givebutter.status} for campaign ${check.campaignId}; the key was not accepted`);
  }

  // Current Pages state: names and types only.
  let pages = { pages_api_ok: null };
  if (env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID) {
    const base = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/pages/projects/${encodeURIComponent(project)}`;
    const got = curlJson(['-fsS', '-H', `Authorization: Bearer ${env.CLOUDFLARE_API_TOKEN}`, '-H', 'Accept: application/json', base]);
    const existing = got?.result?.deployment_configs?.[targetEnv]?.env_vars ?? {};
    pages = {
      pages_api_ok: Boolean(got?.success),
      GIVEBUTTER_API_KEY: existing.GIVEBUTTER_API_KEY ? { present: true, type: existing.GIVEBUTTER_API_KEY.type } : { present: false },
      GIVEBUTTER_CAMPAIGN_ID: existing.GIVEBUTTER_CAMPAIGN_ID ? { present: true, type: existing.GIVEBUTTER_CAMPAIGN_ID.type } : { present: false },
    };
  }

  const report = {
    mode: apply ? 'apply' : 'dry-run',
    project,
    target_env: targetEnv,
    github_values: check.facts,
    givebutter_http_status: givebutter.status,
    givebutter_campaign: givebutter.summary,
    pages_current: pages,
    refusals,
  };

  if (!apply) {
    console.log(JSON.stringify({ ...report, applied: false }, null, 2));
    return refusals.length === 0 ? 0 : 1;
  }
  if (refusals.length > 0) {
    console.log(JSON.stringify({ ...report, applied: false }, null, 2));
    fail(`refusing to write: ${refusals.join('; ')}`);
  }
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) fail('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required to apply');

  const dir = mkdtempSync(join(tmpdir(), 'lgfc-wrangler-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'lgfc-givebutter-secrets-sync', private: true }, null, 2));
  const install = spawnSync('npm', ['install', 'wrangler@4', '--no-fund', '--no-audit'], { cwd: dir, encoding: 'utf8' });
  if (install.status !== 0) fail('npm install wrangler failed in isolated dir');

  const values = { GIVEBUTTER_API_KEY: check.apiKey, GIVEBUTTER_CAMPAIGN_ID: check.campaignId };
  for (const [name, value] of Object.entries(values)) {
    console.log(`wrangler pages secret put ${name} --env ${targetEnv} …`);
    const result = spawnSync(
      join(dir, 'node_modules', '.bin', 'wrangler'),
      ['pages', 'secret', 'put', name, '--project-name', project, '--env', targetEnv, '--cwd', dir],
      { cwd: dir, input: value, encoding: 'utf8', env: { ...env } },
    );
    const scrub = (text) => String(text ?? '').split(check.apiKey).join('[redacted]');
    if (result.stdout) process.stdout.write(scrub(result.stdout));
    if (result.stderr) process.stderr.write(scrub(result.stderr));
    if (result.status !== 0) fail(`wrangler put ${name} failed`);
  }
  console.log(JSON.stringify({ ...report, applied: true, keys_written: Object.keys(values) }, null, 2));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main()
    .then((code) => process.exit(code ?? 0))
    .catch((error) => fail(String(error?.message ?? error)));
}
