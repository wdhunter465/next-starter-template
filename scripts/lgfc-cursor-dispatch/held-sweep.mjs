#!/usr/bin/env node
/**
 * Scheduled sweep that wakes Cursor for held, unblocked Issues (#6191).
 *
 * `lgfc-cursor-dispatch` fires only when a routing label is added, so an Issue that
 * Cursor already holds gets no wake. This sweep lists the eligible held Issues and
 * starts the existing wake route with `workflow_dispatch` (events made with GITHUB_TOKEN do
 * not start other workflows; `workflow_dispatch` does). The only label it ever adds is
 * `agent:cursor` on an unassigned Issue it adopts (#6228). It never comments on an Issue, and keeps API calls to a handful per run (#6144).
 *
 * Identifiers only: Issue bodies are read to find `Runtime: cloud` and are never passed
 * to a shell or a CLI argument.
 */

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const REPO = 'wdhunter465/next-starter-template';
export const DISPATCH_WORKFLOW = 'lgfc-cursor-dispatch.yml';
export const HEALTH_WORKFLOW = 'lgfc-cursor-runner-health.yml';
export const MAX_PER_SWEEP = 3;
export const MAX_ADOPT_PER_SWEEP = 1;
export const RECENT_UPDATE_MS = 2 * 60 * 60 * 1000;

const AGENT_LABEL = 'agent:cursor';
const WORK_LABELS = ['status:active', 'status:ready', 'handoff:ready'];
const STREAM_LABEL = 'stream:immediate';
export const BLOCKING_LABELS = [
  'wait:product',
  'wait:review',
  'wait:dependency',
  'status:hold',
  'ops:hold',
  'ops:monitoring',
];
const OPS_PRIORITY_LABELS = ['ops:priority:1', 'ops:priority:2', 'ops:priority:3', 'ops:priority:4'];

function labelNames(issue) {
  return (issue.labels || []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
}

/** An Operations interrupt: `team:operations` with `ops:priority:1` to `4`. */
export function isOperationsInterrupt(issue) {
  const names = labelNames(issue);
  return names.includes('team:operations') && names.some((n) => OPS_PRIORITY_LABELS.includes(n));
}

/** `Runtime: cloud` on its own line in the Issue body (CURSOR-RUNTIME-ROUTING). */
export function declaresCloudRuntime(issue) {
  return /^\s*(?:[-*]\s*)?\**runtime\**\s*:\s*\**\s*cloud\b/im.test(String(issue.body || ''));
}

/**
 * Why an Issue is not woken, or `null` when it is eligible. Order matters only for the
 * reason that is reported.
 */
export function skipReason(issue, now = Date.now()) {
  if (issue.pull_request) return 'pull_request';
  if (issue.state && issue.state !== 'open') return 'not_open';
  const names = labelNames(issue);
  if (!names.includes(AGENT_LABEL)) return 'not_cursor';
  const agents = names.filter((n) => n.startsWith('agent:'));
  if (agents.length > 1) return 'conflicting_agent_labels';
  const blocker = BLOCKING_LABELS.find((n) => names.includes(n));
  if (blocker) return `blocked:${blocker}`;
  if (!names.includes(STREAM_LABEL)) return 'not_stream_immediate';
  if (!WORK_LABELS.some((n) => names.includes(n))) return 'no_work_label';
  if (declaresCloudRuntime(issue)) return 'runtime_cloud';
  const updated = Date.parse(issue.updated_at || '');
  if (Number.isFinite(updated) && now - updated < RECENT_UPDATE_MS) return 'updated_within_2h';
  return null;
}

/**
 * An open Issue nobody owns (no `agent:*` label) that is immediate, has a work label and no
 * blocker. The sweep may adopt it for Cursor (#6228).
 */
export function isAdoptable(issue, now = Date.now()) {
  if (issue.pull_request) return false;
  if (issue.state && issue.state !== 'open') return false;
  const names = labelNames(issue);
  if (names.some((n) => n.startsWith('agent:'))) return false;
  if (!names.includes(STREAM_LABEL)) return false;
  if (!WORK_LABELS.some((n) => names.includes(n))) return false;
  if (BLOCKING_LABELS.some((n) => names.includes(n))) return false;
  if (declaresCloudRuntime(issue)) return false;
  const updated = Date.parse(issue.updated_at || '');
  if (Number.isFinite(updated) && now - updated < RECENT_UPDATE_MS) return false;
  return true;
}

/** Operations interrupts first, then oldest `updated_at`, then lowest number. */
function byPriority(a, b) {
  const ops = Number(isOperationsInterrupt(b)) - Number(isOperationsInterrupt(a));
  if (ops !== 0) return ops;
  const byUpdated = Date.parse(a.updated_at) - Date.parse(b.updated_at);
  if (byUpdated !== 0) return byUpdated;
  return a.number - b.number;
}

/**
 * Pure selection: considered, chosen (at most `max`), skipped with reasons.
 * Operations interrupts first, then oldest `updated_at` first, then lowest number.
 */
export function selectIssues(issues, { now = Date.now(), max = MAX_PER_SWEEP } = {}) {
  const skipped = [];
  const eligible = [];
  for (const issue of issues) {
    const reason = skipReason(issue, now);
    if (reason) skipped.push({ number: issue.number, reason });
    else eligible.push(issue);
  }
  eligible.sort(byPriority);
  const chosen = eligible.slice(0, max);
  for (const issue of eligible.slice(max)) skipped.push({ number: issue.number, reason: 'over_cap' });
  return { considered: issues.length, chosen, skipped };
}

function api(token, fetchImpl) {
  return async function call(path, init = {}) {
    const res = await fetchImpl(`https://api.github.com${path}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'lgfc-cursor-held-sweep',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    let body = null;
    if (res.status !== 204) {
      try {
        body = await res.json();
      } catch {
        body = null;
      }
    }
    return { ok: res.ok, status: res.status, body };
  };
}

/**
 * Run one sweep. Returns a result object; never throws for an API refusal, so the run
 * summary can say what happened.
 */
export async function runSweep({ token, dryRun = true, now = Date.now(), fetchImpl = fetch, repo = REPO } = {}) {
  const call = api(token, fetchImpl);
  const result = { dryRun, skippedSweep: null, considered: 0, dispatched: [], failed: [], skipped: [], wouldDispatch: [], adopted: [], wouldAdopt: [], waitProduct: [] };

  // 1. Runner health: the sweep does nothing while the last completed check did not succeed.
  const health = await call(
    `/repos/${repo}/actions/workflows/${HEALTH_WORKFLOW}/runs?status=completed&per_page=1`,
  );
  if (!health.ok) {
    result.skippedSweep = `runner_health_lookup_failed:http_${health.status}`;
    return result;
  }
  const last = (health.body?.workflow_runs || [])[0];
  if (!last) {
    result.skippedSweep = 'runner_health_no_completed_run';
    return result;
  }
  if (last.conclusion !== 'success') {
    result.skippedSweep = `runner_health_not_success:${last.conclusion}`;
    return result;
  }

  // 2. Held Cursor Issues: one list call (labels filter), a second page only if it is full.
  const issues = [];
  for (let page = 1; page <= 2; page += 1) {
    const res = await call(
      `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(AGENT_LABEL)}&per_page=100&page=${page}`,
    );
    if (!res.ok) {
      result.skippedSweep = `issue_list_failed:http_${res.status}`;
      return result;
    }
    issues.push(...(res.body || []));
    if ((res.body || []).length < 100) break;
  }

  const { considered, chosen, skipped } = selectIssues(issues, { now });
  result.considered = considered;
  result.skipped = skipped;

  // 2b. All open Issues: adopt unassigned ones with spare capacity, and list wait:product (#6228).
  const all = [];
  for (let page = 1; page <= 2; page += 1) {
    const res = await call(`/repos/${repo}/issues?state=open&per_page=100&page=${page}`);
    if (!res.ok) break;
    all.push(...(res.body || []));
    if ((res.body || []).length < 100) break;
  }
  result.waitProduct = all
    .filter((i) => !i.pull_request && labelNames(i).includes('wait:product'))
    .map((i) => i.number)
    .sort((a, b) => a - b);
  const spare = Math.min(MAX_ADOPT_PER_SWEEP, MAX_PER_SWEEP - chosen.length);
  const adopt = all.filter((i) => isAdoptable(i, now)).sort(byPriority).slice(0, Math.max(0, spare));
  const toDispatch = [...chosen];
  for (const issue of adopt) {
    if (dryRun) {
      result.wouldAdopt.push(issue.number);
      continue;
    }
    const res = await call(`/repos/${repo}/issues/${issue.number}/labels`, {
      method: 'POST',
      body: JSON.stringify({ labels: [AGENT_LABEL] }),
    });
    if (res.ok) {
      result.adopted.push(issue.number);
      toDispatch.push(issue);
    } else result.failed.push({ number: issue.number, status: res.status });
  }

  // 3. One dispatch per Issue; dry run lists and sends nothing.
  for (const issue of toDispatch) {
    if (dryRun) {
      result.wouldDispatch.push(issue.number);
      continue;
    }
    const res = await call(`/repos/${repo}/actions/workflows/${DISPATCH_WORKFLOW}/dispatches`, {
      method: 'POST',
      body: JSON.stringify({
        ref: 'main',
        inputs: { issue_number: String(issue.number), confirmation: 'CURSOR_DISPATCH', dry_run: 'false' },
      }),
    });
    if (res.ok) result.dispatched.push(issue.number);
    else result.failed.push({ number: issue.number, status: res.status });
  }
  return result;
}

export function formatSummary(result) {
  const lines = ['## LGFC Cursor held-Issue sweep', `- Mode: ${result.dryRun ? 'dry run (nothing dispatched)' : 'live'}`];
  if (result.skippedSweep) {
    lines.push(`- Sweep skipped: \`${result.skippedSweep}\`; nothing was dispatched.`);
    return lines.join('\n');
  }
  lines.push(`- Issues considered: ${result.considered}`);
  if (result.dryRun) {
    lines.push(`- Would dispatch: ${result.wouldDispatch.map((n) => `#${n}`).join(', ') || 'none'}`);
  } else {
    lines.push(`- Dispatched: ${result.dispatched.map((n) => `#${n}`).join(', ') || 'none'}`);
    for (const f of result.failed) lines.push(`- Dispatch refused for #${f.number}: HTTP ${f.status}`);
  }
  if (result.dryRun) lines.push(`- Would adopt (unassigned): ${result.wouldAdopt.map((n) => `#${n}`).join(', ') || 'none'}`);
  else lines.push(`- Adopted (unassigned, labeled agent:cursor): ${result.adopted.map((n) => `#${n}`).join(', ') || 'none'}`);
  lines.push(`- wait:product digest for Product Authority (${result.waitProduct.length}): ${result.waitProduct.map((n) => `#${n}`).join(', ') || 'none'}`);
  const counts = {};
  for (const s of result.skipped) counts[s.reason] = (counts[s.reason] || 0) + 1;
  lines.push('- Skipped:');
  const reasons = Object.keys(counts).sort();
  if (reasons.length === 0) lines.push('  - none');
  for (const reason of reasons) {
    const nums = result.skipped.filter((s) => s.reason === reason).map((s) => `#${s.number}`);
    lines.push(`  - \`${reason}\` (${nums.length}): ${nums.join(', ')}`);
  }
  return lines.join('\n');
}

async function main() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) {
    console.error('GITHUB_TOKEN is not set');
    process.exit(1);
  }
  const dryRun = String(process.env.SWEEP_DRY_RUN ?? 'true') !== 'false';
  const result = await runSweep({ token, dryRun });
  const summary = formatSummary(result);
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  // A refused dispatch fails the run so the failure is visible, not silent.
  if (result.failed.length > 0) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
