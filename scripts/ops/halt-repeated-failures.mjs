#!/usr/bin/env node
// Halts a scheduled workflow after 3 consecutive failures (#4589, #4637).
// Policy: docs/governance/OPERATIONS-AND-RECOVERY.md, "Repeated Action failure halt".
// Procedure: docs/how-to/ci/workflow-failure-exception-issues.md.
//
// Behavior:
//   - covers workflows whose file has a `schedule:` trigger (never PR, push or workflow_run gates)
//   - looks at the 3 newest completed runs on the default branch; success restarts the count,
//     cancelled/skipped runs are ignored
//   - 3 failures: open one Operations Issue first, then disable the workflow
//   - Production-protecting jobs (ALERT_ONLY) get the Issue but are never disabled
//   - GITHUB_TOKEN only (actions: write to disable, issues: write for the Issue)
//   - API budget (#6151, parent #6144): one workflow listing per sweep supplies every state,
//     so reads stay within readCallBound(files) when the listing works; 403/429 rate-limit
//     responses are retried with a bounded wait; calls per sweep are logged and summarized

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exceptionMarker, haltMarker } from '../ci/ops-exception-markers.mjs';

export const FAILURE_LIMIT = 3;
export const SELF = 'ops-halt-repeated-failures.yml';
export const ISSUE_PAGES = 3;
export const WORKFLOW_PAGES = 3;
export const RETRY_LIMIT = 3;
// The job has a 10-minute timeout, so one wait and the whole sweep's waits are both capped.
export const MAX_RETRY_WAIT_MS = 60_000;
export const RETRY_BUDGET_MS = 180_000;

// Reads in a sweep when the workflow listing succeeds: the ops-exception Issue pages, the
// workflow listing pages, and one runs read per scheduled workflow. Retries are extra.
export function readCallBound(fileCount) {
  return ISSUE_PAGES + WORKFLOW_PAGES + fileCount;
}
// An Operations Issue is an actionable interrupt only when it carries exactly one ops:priority:N
// (docs/governance/WORK-QUEUES-AND-COLLABORATION.md). A halted Action is priority 2; a
// Production-protecting job that keeps failing is priority 1.
export const HALT_LABELS = ['team:operations', 'ops-exception', 'ops-halted', 'ops:priority:2'];
export const ALERT_LABELS = ['team:operations', 'ops-exception', 'ops:priority:1'];

// Jobs that protect Production. Silently stopping them is worse than repeated failure,
// so they alert and keep running. Product Authority confirms this list (#4637, #5486).
export const ALERT_ONLY = new Set([
  'ops-d1-backup-scheduled-daily-3268.yml',
  'ops-d1-backup-scheduled-quarterly-drill-3268.yml',
  'snapshot.yml',
  'production-audit.yml',
  'ops-site-uptime-probe.yml',
  'ops-synthetic-signin-check.yml',
  'b2-d1-daily-sync.yml',
  'ops-scheduled-job-health.yml',
  'ops-production-edge-health.yml',
  'lgfc-cursor-runner-health.yml',
]);

const COUNTED = new Set(['success', 'failure', 'timed_out']);
const FAILED = new Set(['failure', 'timed_out']);

export function markerFor(file) {
  return haltMarker(file);
}

// Newest failed run a halt record covers. After a person re-enables the workflow the old
// failures stay in its history, so later sweeps only count runs newer than this id.
export function lastRunMarker(runId) {
  return `<!-- ops-halt-last-run:${runId} -->`;
}

export function findRecord(issues, file, name) {
  // #5328: match halt-file or shared workflow-name markers. Prefer an open Issue for
  // updates; take the highest lastRunId across matches so a closed halt still covers old runs.
  const matches = (issues || []).filter((issue) => {
    if (issue.pull_request || typeof issue.body !== 'string') return false;
    if (issue.body.includes(markerFor(file))) return true;
    if (name && issue.body.includes(exceptionMarker(name))) return true;
    return false;
  });
  if (matches.length === 0) return null;
  let lastRunId = 0;
  for (const match of matches) {
    const seen = match.body.match(/<!-- ops-halt-last-run:(\d+) -->/);
    if (seen) lastRunId = Math.max(lastRunId, Number(seen[1]));
  }
  const primary = matches.find((issue) => issue.state === 'open') || matches[0];
  return { number: primary.number, state: primary.state || 'open', body: primary.body, lastRunId };
}

export function isScheduled(text) {
  return /^\s{2}schedule:\s*$/m.test(text) || /^on:\s*\[[^\]]*\bschedule\b/m.test(text);
}

export function listScheduledWorkflows(dir) {
  return fs
    .readdirSync(dir)
    .filter((name) => /\.ya?ml$/.test(name) && name !== SELF)
    .filter((name) => isScheduled(fs.readFileSync(path.join(dir, name), 'utf8')))
    .sort();
}

// runs: newest first, as the Actions API returns them.
export function consecutiveFailures(runs, limit = FAILURE_LIMIT) {
  const failures = [];
  for (const run of runs) {
    if (!COUNTED.has(run.conclusion)) continue;
    if (!FAILED.has(run.conclusion)) break;
    failures.push(run);
    if (failures.length >= limit) break;
  }
  return failures;
}

export function renderHaltBody({ file, name, failures, alertOnly }) {
  const runs = failures.map((run) => `- ${run.html_url} (${run.event}, ${run.created_at})`);
  return [
    // Carry both markers so either opener can find this Issue (#5328).
    exceptionMarker(name),
    markerFor(file),
    lastRunMarker(failures[0].id),
    '',
    alertOnly
      ? `## Alert: ${name} failed ${FAILURE_LIMIT} times in a row (not halted)`
      : `## Halted: ${name} failed ${FAILURE_LIMIT} times in a row`,
    '',
    `- Workflow file: \`.github/workflows/${file}\``,
    `- Failed runs on the default branch:`,
    ...runs,
    '',
    alertOnly
      ? 'This job protects Production, so it keeps running and is not disabled. Operations treats this as a priority exception.'
      : 'The workflow is now disabled and makes no further attempts. It will not add comments or open more Issues until it is re-enabled.',
    '',
    '## Operations next steps',
    '',
    '1. Open the failed runs above and read the failing step.',
    '2. Decide: a real fault (fix it under a source Issue), a missing secret or configuration (record who provisions it), or an accepted state (record the decision).',
    alertOnly
      ? '3. Close this Issue with a comment naming the fix or decision.'
      : `3. Re-enable: Actions tab, \`${name}\`, "Enable workflow" (or \`gh workflow enable ${file}\`). A successful run restarts the failure count.`,
    alertOnly ? '' : '4. Close this Issue with a comment naming the fix or decision.',
    '',
    'Opened automatically (#4637, policy in `docs/governance/OPERATIONS-AND-RECOVERY.md`). It is never closed automatically.',
  ].filter((line) => line !== undefined).join('\n');
}

export async function sweep({ files, api, repo, branch, alertOnly = ALERT_ONLY, log = () => {} }) {
  const outcomes = [];
  // Open and closed records, newest first: the newest one per workflow is its halt record.
  const records = [];
  for (let page = 1; page <= ISSUE_PAGES; page += 1) {
    const batch = (await api('GET', `/repos/${repo}/issues?state=all&labels=${encodeURIComponent('ops-exception')}&per_page=100&page=${page}`)) || [];
    records.push(...batch);
    if (batch.length < 100) break;
  }
  const listed = await listWorkflows({ api, repo, log });
  for (const file of files) {
    try {
      outcomes.push(...(await sweepOne({ file, api, repo, branch, alertOnly, log, records, listed })));
    } catch (error) {
      // One workflow's API error must not stop the others from being checked.
      outcomes.push({ file, action: 'error', reason: error.message });
    }
  }
  return outcomes;
}

// Every workflow's state from one paginated listing, keyed by file name. Returns null when
// the listing fails, so each file falls back to its own lookup.
export async function listWorkflows({ api, repo, log = () => {} }) {
  const byFile = new Map();
  try {
    for (let page = 1; page <= WORKFLOW_PAGES; page += 1) {
      const listed = (await api('GET', `/repos/${repo}/actions/workflows?per_page=100&page=${page}`)) || {};
      const batch = listed.workflows || [];
      for (const workflow of batch) {
        if (typeof workflow.path === 'string') byFile.set(path.basename(workflow.path), workflow);
      }
      if (batch.length < 100 || (Number.isFinite(listed.total_count) && byFile.size >= listed.total_count)) break;
    }
  } catch (error) {
    log(`Workflow listing failed (${error.message}); looking up each workflow instead.`);
    return null;
  }
  return byFile;
}

async function sweepOne({ file, api, repo, branch, alertOnly, log, records, listed }) {
  const outcomes = [];
  let workflow = listed?.get(file);
  if (!workflow) {
    try {
      workflow = await api('GET', `/repos/${repo}/actions/workflows/${file}`);
    } catch (error) {
      outcomes.push({ file, action: 'skipped', reason: `workflow lookup failed: ${error.message}` });
      return outcomes;
    }
  }
  if (workflow.state !== 'active') {
    outcomes.push({ file, action: 'skipped', reason: `state ${workflow.state}` });
    return outcomes;
  }
  let runs;
  try {
    const listed = await api(
      'GET',
      `/repos/${repo}/actions/workflows/${file}/runs?branch=${encodeURIComponent(branch)}&status=completed&per_page=10`,
    );
    runs = listed.workflow_runs || [];
  } catch (error) {
    outcomes.push({ file, action: 'skipped', reason: `runs lookup failed: ${error.message}` });
    return outcomes;
  }
  const record = findRecord(records, file, workflow.name);
  const failures = consecutiveFailures(runs.filter((run) => run.id > (record?.lastRunId || 0)));
  if (failures.length < FAILURE_LIMIT) {
    outcomes.push({ file, action: 'ok' });
    return outcomes;
  }

  const isAlertOnly = alertOnly.has(file);
  const existing = record && record.state === 'open' ? record : null;

  if (isAlertOnly) {
    if (existing) {
      await api('POST', `/repos/${repo}/issues/${existing.number}/comments`, {
        body: `Alert (already open): ${workflow.name} failed ${FAILURE_LIMIT} times in a row (not halted).\n${failures.map((run) => `- ${run.html_url}`).join('\n')}`,
      });
      outcomes.push({ file, action: 'alert-already-open', number: existing.number });
      return outcomes;
    }
    const created = await api('POST', `/repos/${repo}/issues`, {
      title: `OPS ALERT: ${workflow.name} failed ${FAILURE_LIMIT} times in a row (not halted)`,
      body: renderHaltBody({ file, name: workflow.name, failures, alertOnly: true }),
      labels: ALERT_LABELS,
    });
    outcomes.push({ file, action: 'alerted', number: created.number });
    return outcomes;
  }

  // Report first so a halt is never silent, then stop the attempts.
  let number;
  if (existing) {
    let body = existing.body || '';
    if (!body.includes(markerFor(file))) {
      body = `${exceptionMarker(workflow.name)}\n${markerFor(file)}\n${lastRunMarker(failures[0].id)}\n${body}`;
    } else if (/<!-- ops-halt-last-run:\d+ -->/.test(body)) {
      body = body.replace(/<!-- ops-halt-last-run:\d+ -->/, lastRunMarker(failures[0].id));
    } else {
      body = `${lastRunMarker(failures[0].id)}\n${body}`;
    }
    await api('PATCH', `/repos/${repo}/issues/${existing.number}`, {
      body,
      labels: HALT_LABELS,
    });
    await api('POST', `/repos/${repo}/issues/${existing.number}/comments`, {
      body: `Halted after ${FAILURE_LIMIT} consecutive failures (reusing open exception for this workflow):\n${failures.map((run) => `- ${run.html_url}`).join('\n')}`,
    });
    number = existing.number;
  } else {
    const created = await api('POST', `/repos/${repo}/issues`, {
      title: `OPS HALTED: ${workflow.name} halted after ${FAILURE_LIMIT} consecutive failures`,
      body: renderHaltBody({ file, name: workflow.name, failures, alertOnly: false }),
      labels: HALT_LABELS,
    });
    number = created.number;
  }
  try {
    await api('PUT', `/repos/${repo}/actions/workflows/${file}/disable`);
    outcomes.push({ file, action: 'halted', number });
    log(`Halted ${file}; Issue #${number}`);
  } catch (error) {
    await api('POST', `/repos/${repo}/issues/${number}/comments`, {
      body: `Could not disable \`${file}\` (${error.message}). It is still running; Operations should disable it by hand.`,
    });
    outcomes.push({ file, action: 'halt-failed', number, reason: error.message });
  }
  return outcomes;
}

// Wait before retrying a rate-limited response, or null when it is not a rate limit or the
// wait would exceed MAX_RETRY_WAIT_MS (an exhausted hourly limit is not worth waiting for).
export function rateLimitWaitMs({ status, headers, text = '' }, attempt, now = Date.now()) {
  if (status !== 403 && status !== 429) return null;
  const retryAfter = Number(headers.get('retry-after'));
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = Number(headers.get('x-ratelimit-reset'));
  let wait;
  if (retryAfter > 0) wait = retryAfter * 1000;
  else if (remaining === '0' && reset > 0) wait = Math.max(reset * 1000 - now, 1000);
  else if (status === 429 || /rate limit/i.test(text)) wait = 1000 * 2 ** attempt;
  else return null;
  return wait <= MAX_RETRY_WAIT_MS ? wait : null;
}

const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function makeApi(token, { dryRun = false, fetchImpl = fetch, sleep = defaultSleep, now = Date.now, log = () => {} } = {}) {
  const stats = { reads: 0, writes: 0, retries: 0, waitedMs: 0 };
  async function api(method, route, body) {
    if (dryRun && method !== 'GET') {
      stats.writes += 1;
      console.log(`[dry-run] ${method} ${route}${body?.title ? ` — ${body.title}` : ''}`);
      return method === 'POST' && route.endsWith('/issues') ? { number: 0 } : null;
    }
    for (let attempt = 0; ; attempt += 1) {
      if (method === 'GET') stats.reads += 1;
      else stats.writes += 1;
      const response = await fetchImpl(`https://api.github.com${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (response.ok) return response.status === 204 ? null : response.json();
      const text = response.status === 403 ? await response.text().catch(() => '') : '';
      const wait = attempt < RETRY_LIMIT ? rateLimitWaitMs({ status: response.status, headers: response.headers, text }, attempt, now()) : null;
      if (wait === null || stats.waitedMs + wait > RETRY_BUDGET_MS) {
        throw new Error(`GitHub API ${method} ${route} failed: ${response.status}`);
      }
      stats.retries += 1;
      stats.waitedMs += wait;
      log(`GitHub API ${method} ${route} returned ${response.status}; retrying in ${Math.ceil(wait / 1000)}s.`);
      await sleep(wait);
    }
  }
  api.stats = stats;
  return api;
}

async function main() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) throw new Error('GITHUB_TOKEN/GH_TOKEN and GITHUB_REPOSITORY are required.');
  const branch = process.env.DEFAULT_BRANCH || 'main';
  const files = listScheduledWorkflows(path.join(process.cwd(), '.github', 'workflows'));
  const dryRun = process.argv.includes('--dry-run');
  const log = (line) => console.log(line);
  const api = makeApi(token, { dryRun, log });
  const outcomes = await sweep({ files, api, repo, branch, log });
  for (const outcome of outcomes) {
    if (outcome.action !== 'ok') console.log(JSON.stringify(outcome));
  }
  console.log(`Checked ${files.length} scheduled workflows; ${outcomes.filter((o) => o.action === 'halted').length} halted, ${outcomes.filter((o) => o.action === 'alerted').length} alerted.`);
  const { reads, writes, retries } = api.stats;
  const budget = `GitHub API calls this sweep: ${reads} reads (bound ${readCallBound(files.length)} without retries), ${writes} writes, ${retries} retries.`;
  console.log(budget);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${budget}\n`);
  // Halting is the response, not a failure. An API error or a failed halt does fail the run.
  return outcomes.some((o) => o.action === 'error' || o.action === 'halt-failed') ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(error);
    process.exit(2);
  });
}
