#!/usr/bin/env node
/**
 * pages-preview-bindings-check-6333.mjs (#6333)
 *
 * Read-only report of the Cloudflare Pages D1, R2 and KV bindings for Preview and
 * Production. Names and ids only; it never reads or prints a variable value.
 * It does not repeat what two existing workflows already report:
 *   - Preview branch control: ops-pages-preview-branches-6329.yml (dry run)
 *   - Preview variable names: ops-pages-preview-secrets-6331.yml (dry run)
 *
 * Required env: CLOUDFLARE_CONFIG_READ_TOKEN or CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
 * Optional: CLOUDFLARE_PROJECT_NAME (default next-starter-template)
 */
import { pathToFileURL } from 'node:url';

// Identities recorded in wrangler.toml and docs/how-to/operations/bind-pages-preview-d1-dev.md.
export const PRODUCTION_D1 = { name: 'lgfc_lite', id: '22d0dc3e-ad34-43af-8e6a-2063df1a1e04' };
export const DEVELOPMENT_D1 = { name: 'lgfc-litedev', id: '35232809-b4c1-4df9-9f39-2f178b13c378' };

/** Pure: one deployment config reduced to binding names and ids. No variable values. */
export function summarizeBindings(cfg) {
  const by = (a, b) => a.binding.localeCompare(b.binding);
  const d1 = Object.entries(cfg?.d1_databases ?? {}).map(([binding, v]) => ({ binding, id: v?.id ?? null })).sort(by);
  const r2 = Object.entries(cfg?.r2_buckets ?? {}).map(([binding, v]) => ({ binding, bucket: v?.name ?? null })).sort(by);
  const kv = Object.keys(cfg?.kv_namespaces ?? {}).sort();
  return { d1, r2, kv };
}

/** Pure: verdict for the Preview `DB` binding, by id (names are not needed). */
export function previewD1Verdict(previewD1) {
  const db = previewD1.find((d) => d.binding === 'DB');
  if (!db) return 'NO Preview DB binding';
  if (db.id === PRODUCTION_D1.id) return `WARNING: Preview DB points at Production ${PRODUCTION_D1.name}`;
  if (db.id === DEVELOPMENT_D1.id) return `OK: Preview DB points at ${DEVELOPMENT_D1.name}`;
  return `UNEXPECTED: Preview DB id ${db.id} is neither ${DEVELOPMENT_D1.name} nor ${PRODUCTION_D1.name}`;
}

/** Pure: whole report from the Pages project result. */
export function buildReport(project) {
  const preview = summarizeBindings(project?.deployment_configs?.preview);
  const production = summarizeBindings(project?.deployment_configs?.production);
  const prodDb = production.d1.find((d) => d.binding === 'DB');
  return {
    preview,
    production,
    preview_d1_verdict: previewD1Verdict(preview.d1),
    production_d1_ok: prodDb?.id === PRODUCTION_D1.id,
  };
}

/** Pure: markdown for the Issue comment. */
export function renderMarkdown(r, projectName) {
  const none = (rows, f) => (rows.length ? rows.map(f).join('; ') : 'none');
  return [
    `## Pages bindings check (#6333), project ${projectName}`,
    '',
    '- Mode: read-only. Bindings only; no variable values read or printed, no writes.',
    '- Branch control and variable names: see the dry runs of ops-pages-preview-branches-6329 and ops-pages-preview-secrets-6331.',
    `- Preview D1: ${none(r.preview.d1, (d) => `${d.binding} -> ${d.id}`)}`,
    `- Preview D1 verdict: ${r.preview_d1_verdict}`,
    `- Production D1: ${none(r.production.d1, (d) => `${d.binding} -> ${d.id}`)}`,
    `- Production DB is ${PRODUCTION_D1.name}: ${r.production_d1_ok ? 'yes' : 'NO'}`,
    `- Preview R2: ${none(r.preview.r2, (b) => `${b.binding} -> ${b.bucket}`)}`,
    `- Production R2: ${none(r.production.r2, (b) => `${b.binding} -> ${b.bucket}`)}`,
    `- Preview KV bindings: ${r.preview.kv.length ? r.preview.kv.join(', ') : 'none'}`,
    `- Production KV bindings: ${r.production.kv.length ? r.production.kv.join(', ') : 'none'}`,
  ].join('\n');
}

async function main(env = process.env) {
  const token = env.CLOUDFLARE_CONFIG_READ_TOKEN || env.CLOUDFLARE_API_TOKEN;
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const project = env.CLOUDFLARE_PROJECT_NAME || 'next-starter-template';
  if (!token || !account) {
    console.error('A Cloudflare token and CLOUDFLARE_ACCOUNT_ID are required');
    process.exit(1);
  }
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${encodeURIComponent(project)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    console.error(`Pages API HTTP ${res.status}`);
    process.exit(1);
  }
  console.log(renderMarkdown(buildReport(json.result), project));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
