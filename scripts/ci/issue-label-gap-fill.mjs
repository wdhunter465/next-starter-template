#!/usr/bin/env node
/**
 * #6096: fill missing team / stream labels on open Issues (self-healing).
 *
 * Triggers: issue opened/reopened (single Issue) or scheduled / workflow_dispatch (sweep).
 * Rules (never remove an existing team or stream label):
 * - No team:* → add team:operations + needs-triage + one marker comment.
 * - More than one team:* → comment once; do not relabel.
 * - No stream:* → add stream:immediate (Product Authority, 2026-12-14) + one marker comment.
 * - More than one stream:* → comment once; do not relabel.
 * Failure or gap volume over threshold → open/update one Operations Issue.
 * API spend (#6153): rate-limited calls (429, rate-limit 403) retry with capped backoff.
 */

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const TEAM_PREFIX = 'team:';
export const STREAM_PREFIX = 'stream:';
export const DEFAULT_TEAM_LABEL = 'team:operations';
/** Product Authority, 2026-12-15 (#6095): triage state marker added with a missing-team fill. */
export const TRIAGE_LABEL = 'needs-triage';
/** Product Authority, 2026-12-14: default stream for a new Issue with none. */
export const DEFAULT_STREAM_LABEL = 'stream:immediate';
export const MARKER_PREFIX = '<!-- issue-label-gap-fill:';
export const OPS_ALERT_MARKER = '<!-- issue-label-gap-fill:ops-alert -->';
export const GAP_ALERT_THRESHOLD = 25;
export const OPS_ALERT_LABELS = ['team:operations', 'ops-exception', 'ops:priority:3', 'stream:immediate'];

export function labelNames(labels) {
  return (labels || []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
}

export function matching(labels, prefix) {
  return labelNames(labels).filter((n) => n.startsWith(prefix));
}

/**
 * Pure. Plan actions for one open Issue.
 * @returns {{
 *   addLabels: string[],
 *   comments: Array<{ kind: string, body: string }>,
 *   reportOnly: Array<{ kind: string, detail: string }>,
 *   filled: boolean,
 *   flagged: boolean,
 * }}
 */
export function planIssueGapFill({ state, labels, streamDefault = DEFAULT_STREAM_LABEL } = {}) {
  const empty = { addLabels: [], comments: [], reportOnly: [], filled: false, flagged: false };
  if (state && state !== 'open') return empty;

  const teams = matching(labels, TEAM_PREFIX);
  const streams = matching(labels, STREAM_PREFIX);
  const addLabels = [];
  const comments = [];
  const reportOnly = [];
  let filled = false;
  let flagged = false;

  if (teams.length === 0) {
    addLabels.push(DEFAULT_TEAM_LABEL, TRIAGE_LABEL);
    comments.push({
      kind: 'missing_team',
      body: [
        `${MARKER_PREFIX}missing_team -->`,
        '',
        'This Issue had no `team:*` label. Added `team:operations` and `needs-triage` so it is owned and awaiting triage.',
        'Operations will remediate or reassign to the correct team with a stated reason.',
        '',
        '---',
        '_Issue label gap fill (#6096). Posted once per gap type._',
      ].join('\n'),
    });
    filled = true;
  } else if (teams.length > 1) {
    comments.push({
      kind: 'multi_team',
      body: [
        `${MARKER_PREFIX}multi_team -->`,
        '',
        `This Issue carries more than one \`team:*\` label (${teams.map((t) => `\`${t}\``).join(', ')}).`,
        'Operations: keep exactly one owning team and remove the extras. Nothing was changed automatically.',
        '',
        '---',
        '_Issue label gap fill (#6096). Posted once per gap type._',
      ].join('\n'),
    });
    flagged = true;
  }

  if (streams.length === 0) {
    if (streamDefault) {
      addLabels.push(streamDefault);
      comments.push({
        kind: 'missing_stream',
        body: [
          `${MARKER_PREFIX}missing_stream -->`,
          '',
          `This Issue had no \`stream:*\` label. Added \`${streamDefault}\` as the recorded default.`,
          '',
          '---',
          '_Issue label gap fill (#6096). Posted once per gap type._',
        ].join('\n'),
      });
      filled = true;
    } else {
      reportOnly.push({
        kind: 'missing_stream',
        detail: 'no stream:*; default not decided — not changed',
      });
      flagged = true;
    }
  } else if (streams.length > 1) {
    comments.push({
      kind: 'multi_stream',
      body: [
        `${MARKER_PREFIX}multi_stream -->`,
        '',
        `This Issue carries more than one \`stream:*\` label (${streams.map((s) => `\`${s}\``).join(', ')}).`,
        'Keep exactly one stream. Nothing was changed automatically.',
        '',
        '---',
        '_Issue label gap fill (#6096). Posted once per gap type._',
      ].join('\n'),
    });
    flagged = true;
  }

  return { addLabels, comments, reportOnly, filled, flagged };
}

export function hasMarker(comments, kind) {
  const marker = `${MARKER_PREFIX}${kind} -->`;
  return (comments || []).some((c) => typeof c?.body === 'string' && c.body.includes(marker));
}

/** #6153: bounded retry for GitHub rate limits (403 rate-limit, 429). */
export const RATE_LIMIT_MAX_RETRIES = 3;
export const RATE_LIMIT_BASE_DELAY_MS = 2000;
export const RATE_LIMIT_MAX_DELAY_MS = 60000;
/** All waits in one run stay well inside the 15-minute job timeout. */
export const RATE_LIMIT_MAX_TOTAL_WAIT_MS = 180000;

function header(res, name) {
  return res?.headers?.get ? res.headers.get(name) : null;
}

/** Pure. A 429, or a 403 that GitHub marks as a primary or secondary rate limit. */
export function isRateLimited(res) {
  if (!res) return false;
  if (res.status === 429) return true;
  if (res.status !== 403) return false;
  return header(res, 'x-ratelimit-remaining') === '0' || header(res, 'retry-after') !== null;
}

/** Pure. Delay before retry `attempt` (0-based): Retry-After, then rate-limit reset, then exponential; capped. */
export function rateLimitDelayMs(res, attempt, { nowMs = Date.now(), baseMs = RATE_LIMIT_BASE_DELAY_MS, maxMs = RATE_LIMIT_MAX_DELAY_MS } = {}) {
  const retryAfter = Number(header(res, 'retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter * 1000, maxMs);
  const reset = Number(header(res, 'x-ratelimit-reset'));
  if (header(res, 'x-ratelimit-remaining') === '0' && Number.isFinite(reset) && reset > 0) {
    return Math.min(Math.max(reset * 1000 - nowMs, baseMs), maxMs);
  }
  return Math.min(baseMs * 2 ** attempt, maxMs);
}

export function createApi({
  token = process.env.GITHUB_TOKEN,
  repository = process.env.GITHUB_REPOSITORY,
  fetchImpl = (...args) => fetch(...args),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  maxRetries = RATE_LIMIT_MAX_RETRIES,
  maxTotalWaitMs = RATE_LIMIT_MAX_TOTAL_WAIT_MS,
} = {}) {
  let waitedMs = 0;
  return async function api(path, { method = 'GET', body } = {}) {
    for (let attempt = 0; ; attempt += 1) {
      const res = await fetchImpl(`https://api.github.com/repos/${repository}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const delay = isRateLimited(res) && attempt < maxRetries ? rateLimitDelayMs(res, attempt) : null;
      if (delay !== null && waitedMs + delay <= maxTotalWaitMs) {
        waitedMs += delay;
        console.warn(`${method} ${path} -> HTTP ${res.status} rate limited; retry ${attempt + 1}/${maxRetries} in ${delay}ms`);
        await sleep(delay);
        continue;
      }
      if (!res.ok && !(method === 'DELETE' && res.status === 404)) {
        throw new Error(`${method} ${path} -> HTTP ${res.status}`);
      }
      return res.status === 204 ? null : res.json().catch(() => null);
    }
  };
}

let api = createApi();

async function listOpenIssues() {
  const out = [];
  let page = 1;
  for (;;) {
    const batch = await api(`/issues?state=open&per_page=100&page=${page}`);
    if (!Array.isArray(batch) || batch.length === 0) break;
    for (const item of batch) {
      if (item.pull_request) continue;
      out.push(item);
    }
    if (batch.length < 100) break;
    page += 1;
  }
  return out;
}

async function applyPlan(number, plan) {
  const summary = { number, filled: plan.filled, flagged: plan.flagged, added: [], commented: [], reportOnly: plan.reportOnly };
  if (plan.addLabels.length) {
    await api(`/issues/${number}/labels`, { method: 'POST', body: { labels: plan.addLabels } });
    summary.added = plan.addLabels;
  }
  if (plan.comments.length) {
    const comments = await api(`/issues/${number}/comments?per_page=100`);
    for (const c of plan.comments) {
      if (hasMarker(comments, c.kind)) continue;
      await api(`/issues/${number}/comments`, { method: 'POST', body: { body: c.body } });
      summary.commented.push(c.kind);
    }
  }
  return summary;
}

export function shouldRaiseOpsAlert({ failure, filledCount, flaggedCount, threshold = GAP_ALERT_THRESHOLD }) {
  if (failure) return true;
  return filledCount + flaggedCount > threshold;
}

export function renderOpsAlertBody({ failure, filledCount, flaggedCount, runUrl, details }) {
  return [
    OPS_ALERT_MARKER,
    '',
    '## Issue label gap fill process alert (#6096)',
    '',
    failure
      ? `- Failure: ${failure}`
      : `- Gap volume above threshold (${GAP_ALERT_THRESHOLD}): filled ${filledCount}, flagged ${flaggedCount}.`,
    runUrl ? `- Run: ${runUrl}` : null,
    details ? `- Detail: ${details}` : null,
    '',
    'Operations: inspect the workflow run, fix the process or the backlog, then close this Issue.',
  ]
    .filter((line) => line !== null)
    .join('\n');
}

/** One filtered call: the alert Issue always carries `ops-exception`. */
async function findOpenOpsAlert() {
  const batch = await api('/issues?state=open&labels=ops-exception&per_page=100');
  return (Array.isArray(batch) ? batch : []).find(
    (i) => !i.pull_request && typeof i.body === 'string' && i.body.includes(OPS_ALERT_MARKER),
  );
}

async function ensureOpsAlert(payload) {
  const existing = await findOpenOpsAlert();
  const body = renderOpsAlertBody(payload);
  if (existing) {
    await api(`/issues/${existing.number}/comments`, {
      method: 'POST',
      body: { body: `Update from gap-fill run.\n\n${body}` },
    });
    return { action: 'commented', number: existing.number };
  }
  const created = await api('/issues', {
    method: 'POST',
    body: {
      title: 'OPS: Issue label gap-fill process alert (#6096)',
      body,
      labels: OPS_ALERT_LABELS,
    },
  });
  return { action: 'opened', number: created?.number };
}

async function processOneIssue(issue) {
  const plan = planIssueGapFill({ state: issue.state, labels: issue.labels });
  if (!plan.filled && !plan.flagged && plan.addLabels.length === 0 && plan.comments.length === 0 && plan.reportOnly.length === 0) {
    return { number: issue.number, filled: false, flagged: false, added: [], commented: [], reportOnly: [] };
  }
  // Stream-only report with no comments/labels still counts as flagged for the summary.
  if (plan.reportOnly.length && !plan.comments.length && !plan.addLabels.length) {
    console.log(`#${issue.number}: report-only ${plan.reportOnly.map((r) => r.kind).join(', ')}`);
    return { number: issue.number, filled: false, flagged: true, added: [], commented: [], reportOnly: plan.reportOnly };
  }
  return applyPlan(issue.number, plan);
}

export async function main({ apiImpl } = {}) {
  if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPOSITORY) {
    throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY are required');
  }
  api = apiImpl || createApi();

  const eventName = process.env.GITHUB_EVENT_NAME || '';
  const runUrl = process.env.GITHUB_RUN_URL || '';
  let filledCount = 0;
  let flaggedCount = 0;
  const results = [];

  try {
    if (eventName === 'issues') {
      const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
      const number = event.issue?.number;
      if (!number || event.issue.pull_request) return;
      const issue = await api(`/issues/${number}`);
      const result = await processOneIssue(issue);
      results.push(result);
      if (result.filled) filledCount += 1;
      if (result.flagged) flaggedCount += 1;
      console.log(JSON.stringify({ mode: 'single', result }, null, 2));
    } else {
      const issues = await listOpenIssues();
      for (const issue of issues) {
        const result = await processOneIssue(issue);
        if (result.filled || result.flagged || result.added?.length || result.commented?.length) {
          results.push(result);
        }
        if (result.filled) filledCount += 1;
        if (result.flagged) flaggedCount += 1;
      }
      console.log(JSON.stringify({ mode: 'sweep', filledCount, flaggedCount, results }, null, 2));
    }

    if (shouldRaiseOpsAlert({ filledCount, flaggedCount })) {
      const alert = await ensureOpsAlert({ filledCount, flaggedCount, runUrl });
      console.log(`ops alert: ${alert.action} #${alert.number}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    try {
      const alert = await ensureOpsAlert({ failure: message, filledCount, flaggedCount, runUrl });
      console.error(`ops alert after failure: ${alert.action} #${alert.number}`);
    } catch (alertError) {
      console.error(`could not open ops alert: ${alertError instanceof Error ? alertError.message : String(alertError)}`);
    }
    process.exitCode = 1;
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main();
}
