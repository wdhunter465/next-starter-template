#!/usr/bin/env node
/**
 * pages-preview-check.mjs (#6333)
 *
 * Read-only report of the Cloudflare Pages Preview state. Names only: it never prints a
 * variable value. Reads the Pages project (and the D1 list when the token allows it).
 *
 * Required env: CLOUDFLARE_CONFIG_READ_TOKEN or CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
 * Optional: CLOUDFLARE_PROJECT_NAME (default next-starter-template)
 */
import { pathToFileURL } from 'node:url';

export const EXPECTED_PREVIEW_VARIABLES = [
  'ADMIN_EMAILS',
  'AI_REVIEW_ENABLED',
  'AI_REVIEW_ALLOW_ADMIN',
  'AI_REVIEW_TOKEN',
  'B2_READ_KEY_ID',
  'B2_READ_APP_KEY',
  'PUBLIC_B2_BASE_URL',
];
export const EXPECTED_PREVIEW_D1_NAME = 'lgfc-litedev';
export const PRODUCTION_D1_NAME = 'lgfc_lite';

const sortedNames = (obj) => Object.keys(obj ?? {}).sort();

/** Pure: one deployment config (production or preview) reduced to names and ids. No values. */
export function summarizeConfig(cfg, d1NamesById = {}) {
  const variables = Object.entries(cfg?.env_vars ?? {})
    .map(([name, v]) => ({ name, type: String(v?.type ?? 'unknown') }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const d1 = Object.entries(cfg?.d1_databases ?? {})
    .map(([binding, v]) => ({
      binding,
      database_id: v?.id ?? null,
      database_name: d1NamesById[v?.id] ?? null,
    }))
    .sort((a, b) => a.binding.localeCompare(b.binding));
  const r2 = Object.entries(cfg?.r2_buckets ?? {})
    .map(([binding, v]) => ({ binding, bucket_name: v?.name ?? null }))
    .sort((a, b) => a.binding.localeCompare(b.binding));
  return { variables, d1, r2, kv_bindings: sortedNames(cfg?.kv_namespaces) };
}

/** Pure: whole report from the Pages project result. */
export function buildReport(project, d1NamesById = {}) {
  const source = project?.source?.config ?? {};
  const production = summarizeConfig(project?.deployment_configs?.production, d1NamesById);
  const preview = summarizeConfig(project?.deployment_configs?.preview, d1NamesById);
  const previewNames = preview.variables.map((v) => v.name);
  const missing = EXPECTED_PREVIEW_VARIABLES.filter((n) => !previewNames.includes(n));
  const dbNames = preview.d1.map((d) => d.database_name);
  let d1Verdict;
  if (preview.d1.length === 0) d1Verdict = 'NO Preview D1 binding';
  else if (dbNames.every((n) => n === null)) d1Verdict = 'Preview D1 bound, database name not readable with this token (compare ids)';
  else if (dbNames.includes(PRODUCTION_D1_NAME)) d1Verdict = `WARNING: Preview D1 points at Production ${PRODUCTION_D1_NAME}`;
  else if (dbNames.includes(EXPECTED_PREVIEW_D1_NAME)) d1Verdict = `OK: Preview D1 points at ${EXPECTED_PREVIEW_D1_NAME}`;
  else d1Verdict = `Preview D1 points at ${dbNames.join(', ')} (expected ${EXPECTED_PREVIEW_D1_NAME})`;
  return {
    production_branch: project?.production_branch ?? null,
    branch_control: {
      preview_deployment_setting: source.preview_deployment_setting ?? null,
      preview_branch_includes: source.preview_branch_includes ?? [],
      preview_branch_excludes: source.preview_branch_excludes ?? [],
    },
    preview,
    production,
    preview_expected_variables_missing: missing,
    preview_d1_verdict: d1Verdict,
    preview_r2_bound: preview.r2.length > 0,
  };
}

/** Pure: markdown for the Issue comment. */
export function renderMarkdown(r, projectName) {
  const list = (a) => (a.length ? a.join(', ') : 'none');
  const bind = (rows, f) => (rows.length ? rows.map(f).join('; ') : 'none');
  return [
    `## Pages Preview check (#6333), project ${projectName}`,
    '',
    '- Mode: read-only. No values printed, no writes.',
    `- Production branch: ${r.production_branch}`,
    `- Preview setting: ${r.branch_control.preview_deployment_setting}`,
    `- Preview branches included: ${list(r.branch_control.preview_branch_includes)}`,
    `- Preview branches excluded: ${list(r.branch_control.preview_branch_excludes)}`,
    `- Preview variable names (${r.preview.variables.length}): ${list(r.preview.variables.map((v) => `${v.name} [${v.type}]`))}`,
    `- Expected Preview variables missing: ${list(r.preview_expected_variables_missing)}`,
    `- Production variable count: ${r.production.variables.length}`,
    `- Preview D1: ${bind(r.preview.d1, (d) => `${d.binding} -> ${d.database_name ?? d.database_id}`)}`,
    `- Preview D1 verdict: ${r.preview_d1_verdict}`,
    `- Production D1: ${bind(r.production.d1, (d) => `${d.binding} -> ${d.database_name ?? d.database_id}`)}`,
    `- Preview R2: ${bind(r.preview.r2, (b) => `${b.binding} -> ${b.bucket_name}`)}`,
    `- Production R2: ${bind(r.production.r2, (b) => `${b.binding} -> ${b.bucket_name}`)}`,
    `- Preview KV bindings: ${list(r.preview.kv_bindings)}`,
  ].join('\n');
}

async function api(url, token) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok && json.success !== false, status: res.status, result: json.result };
}

async function main(env = process.env) {
  const token = env.CLOUDFLARE_CONFIG_READ_TOKEN || env.CLOUDFLARE_API_TOKEN;
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const project = env.CLOUDFLARE_PROJECT_NAME || 'next-starter-template';
  if (!token || !account) {
    console.error('A Cloudflare token and CLOUDFLARE_ACCOUNT_ID are required');
    process.exit(1);
  }
  const root = `https://api.cloudflare.com/client/v4/accounts/${account}`;
  const proj = await api(`${root}/pages/projects/${encodeURIComponent(project)}`, token);
  if (!proj.ok) {
    console.error(`Pages API HTTP ${proj.status}`);
    process.exit(1);
  }
  const d1NamesById = {};
  const d1 = await api(`${root}/d1/database?per_page=100`, token);
  if (d1.ok && Array.isArray(d1.result)) for (const db of d1.result) d1NamesById[db.uuid] = db.name;
  const md = renderMarkdown(buildReport(proj.result, d1NamesById), project);
  console.log(md);
  if (!d1.ok) console.log(`\n(D1 list not readable with this token: HTTP ${d1.status})`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
