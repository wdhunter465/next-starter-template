#!/usr/bin/env node
/**
 * detect-stale-communication.mjs
 *
 * Source-Issue-first stale / unanswered communication detector (#3188).
 *
 * The detector surfaces at most one deduplicated communication exception per
 * event identity. It does not acknowledge, reassign, approve, or invent a
 * role decision. Cursor Local Bridge eligibility remains label/status-only.
 *
 * Modes:
 *   self-test — offline fixtures (no network)
 *   scan      — fetch open Issues and evaluate comments
 *   apply     — scan, then post missing exception comments (idempotent)
 *
 * Live repo slug is locked to wdhunter465/next-starter-template.
 *
 * API spend (#6150): candidates not updated inside the historical window are
 * not fetched (nothing on them can be stale); comments are read 100 per page;
 * each run stops fetching at --max-calls; 403/429 rate-limit responses are
 * retried with a bounded wait; calls per run are logged and summarized.
 *
 * Requirements: Node 18+; gh CLI for scan/apply.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DEFAULT_LGFC_REPO = 'wdhunter465/next-starter-template';
const ALLOWED_REPOS = new Set([DEFAULT_LGFC_REPO]);
const SLO_MS = 5 * 60 * 1000;
const HISTORICAL_MS = 14 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_POSTS = 3;
export const DEFAULT_MAX_CALLS = 120;
export const COMMENTS_PER_PAGE = 100;
export const MAX_COMMENT_PAGES = 10;
export const RETRY_LIMIT = 3;
export const MAX_RETRY_WAIT_MS = 60_000;
export const RETRY_BUDGET_MS = 180_000;
const EXCEPTION_HEADING = 'COMMUNICATION EXCEPTION';
const MARKER_PREFIX = 'lgfc-stale-communication';

export const REQUEST_EVENTS = Object.freeze({
  'COLLABORATION REQUEST': [
    'COLLABORATION ACKNOWLEDGED',
    'COLLABORATION RESPONSE',
    'COLLABORATION COMPLETE',
  ],
  'PR REVIEW REQUEST': [
    'COLLABORATION ACKNOWLEDGED',
    'APPROVED FOR INTEGRATION',
  ],
  'PROBLEM FOUND': ['GUIDANCE', 'ADJUSTMENT', 'PLAN CHANGE REQUIRED', 'HOLD', 'RESUME'],
  'IMPLEMENTATION HANDOFF': [
    'COLLABORATION ACKNOWLEDGED',
    'CLOSEOUT',
    'APPROVED FOR INTEGRATION',
    'ADJUSTMENT',
    'RESUME',
  ],
});

export const EVENT_NAMES = Object.freeze([
  ...Object.keys(REQUEST_EVENTS),
  ...new Set(Object.values(REQUEST_EVENTS).flat()),
  EXCEPTION_HEADING,
]);

const args = process.argv.slice(2);

function getArg(name, fallback = null) {
  const prefix = `--${name}=`;
  const hit = args.find((arg) => arg.startsWith(prefix));
  if (hit) return hit.slice(prefix.length);
  return args.includes(`--${name}`) ? true : fallback;
}

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

export function resolveRepo(requested = DEFAULT_LGFC_REPO) {
  if (!ALLOWED_REPOS.has(requested)) {
    throw new Error(
      `Refusing repo '${requested}'. Only ${DEFAULT_LGFC_REPO} is allowed.`,
    );
  }
  return requested;
}

export function exceptionId(issueNumber, sourceCommentId) {
  return `${MARKER_PREFIX}:${issueNumber}:${sourceCommentId}`;
}

export function primaryEvent(body) {
  const lines = String(body || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('<!--'));
  for (const line of lines.slice(0, 12)) {
    const heading = line.replace(/^#+\s*/, '');
    for (const name of EVENT_NAMES) {
      if (heading === name || heading.startsWith(`${name} `) || heading.startsWith(`${name}:`)) {
        return name;
      }
    }
  }
  return null;
}

export function isProtectedEscalation(body) {
  const text = String(body || '');
  const targetsPa =
    /product authority|\b@wdhunter465\b|\bbill\b/i.test(text);
  const protectedTopic =
    /\b(cost|legal|privacy|credential|destructive|production go|production decision)\b/i.test(
      text,
    );
  return targetsPa && protectedTopic;
}

export function hasExceptionMarker(comments, id) {
  return comments.some((comment) => String(comment.body || '').includes(`<!-- ${id} -->`));
}

/**
 * @param {Array<{id:string|number, body:string, createdAt:string, source?:string}>} comments
 * @param {{ now?: Date, sloMs?: number, historicalMs?: number, issueNumber?: number }} [options]
 */
export function evaluateStaleCommunication(comments, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const sloMs = options.sloMs ?? SLO_MS;
  const historicalMs = options.historicalMs ?? HISTORICAL_MS;
  const issueNumber = options.issueNumber ?? 0;
  const ordered = [...comments]
    .filter((comment) => (comment.source || 'issue') === 'issue')
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  const findings = [];
  const unmatched = [];

  for (const comment of ordered) {
    const event = primaryEvent(comment.body);
    if (!event) continue;
    if (REQUEST_EVENTS[event]) {
      unmatched.push({ comment, event });
      continue;
    }
    for (let index = unmatched.length - 1; index >= 0; index -= 1) {
      const open = unmatched[index];
      const accepted = REQUEST_EVENTS[open.event] || [];
      if (!accepted.includes(event)) continue;
      unmatched.splice(index, 1);
      findings.push({
        status: 'resolved',
        event: open.event,
        issueNumber,
        sourceCommentId: String(open.comment.id),
      });
      break;
    }
  }

  for (const { comment, event } of unmatched) {
    if (isProtectedEscalation(comment.body)) {
      findings.push({
        status: 'protected_escalation',
        event,
        issueNumber,
        sourceCommentId: String(comment.id),
      });
      continue;
    }

    const id = exceptionId(issueNumber, comment.id);
    if (hasExceptionMarker(ordered, id)) {
      findings.push({
        status: 'already_surfaced',
        event,
        issueNumber,
        sourceCommentId: String(comment.id),
        exceptionId: id,
      });
      continue;
    }

    const ageMs = now.getTime() - Date.parse(comment.createdAt);
    if (!Number.isFinite(ageMs) || ageMs < sloMs) {
      findings.push({
        status: 'pending_not_stale',
        event,
        issueNumber,
        sourceCommentId: String(comment.id),
      });
      continue;
    }
    if (ageMs >= historicalMs) {
      findings.push({
        status: 'historical',
        event,
        issueNumber,
        sourceCommentId: String(comment.id),
      });
      continue;
    }

    findings.push({
      status: 'stale',
      event,
      issueNumber,
      sourceCommentId: String(comment.id),
      exceptionId: id,
      ageMs,
    });
  }

  const prOnlyComments = comments.filter((comment) => comment.source === 'pr');
  for (const comment of prOnlyComments) {
    const event = primaryEvent(comment.body);
    if (!event || !REQUEST_EVENTS[event]) continue;
    findings.push({
      status: 'pr_not_routing_authority',
      event,
      issueNumber,
      sourceCommentId: String(comment.id),
    });
  }

  return findings;
}

/**
 * Acknowledgment-before-unrelated-claim rule.
 * Numbered Operations interrupts may proceed; same-Issue work may proceed to ack.
 */
export function mayClaimUnrelatedWork({
  pendingRequired = false,
  nextIsOpsInterrupt = false,
  pendingOnSameIssue = false,
} = {}) {
  if (!pendingRequired) return { allowed: true, reason: 'no_pending_required_communication' };
  if (nextIsOpsInterrupt) return { allowed: true, reason: 'operations_interrupt_precedence' };
  if (pendingOnSameIssue) return { allowed: true, reason: 'same_issue_acknowledgment' };
  return { allowed: false, reason: 'ack_required_before_unrelated_claim' };
}

export function renderExceptionComment({ issueNumber, event, sourceCommentId, exceptionId: id }) {
  return `## ${EXCEPTION_HEADING}

<!-- ${id} -->

**Source Issue:** #${issueNumber}
**Stale event:** \`${event}\`
**Source comment:** ${sourceCommentId}

This is a bounded, deduplicated communication exception (#3188). It does not acknowledge the event, reassign the Issue, or create a role decision.

Required next action: the target role holder must post the matching source-Issue acknowledgment or owning-role response using the existing event vocabulary.

PR comments, chat, and external notifications do not satisfy this requirement.
`;
}

// Wait before retrying a failed gh call, or null when it is not a rate limit or the wait
// would exceed MAX_RETRY_WAIT_MS (an exhausted hourly limit is not worth waiting for).
export function rateLimitWaitMs(errorText, attempt) {
  const text = String(errorText || '');
  if (!/HTTP 429/.test(text) && !/rate limit/i.test(text)) return null;
  const retryAfter = Number((text.match(/retry-after:\s*(\d+)/i) || [])[1]);
  const wait = retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt;
  return wait <= MAX_RETRY_WAIT_MS ? wait : null;
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function createStats(maxCalls = DEFAULT_MAX_CALLS) {
  return { maxCalls, calls: 0, retries: 0, waitedMs: 0 };
}

function runGh(ghArgs, stats) {
  for (let attempt = 0; ; attempt += 1) {
    stats.calls += 1;
    try {
      return execFileSync('gh', ghArgs, {
        encoding: 'utf8',
        maxBuffer: 1024 * 1024 * 16,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      const text = `${error.stderr || ''}\n${error.message}`;
      const wait = attempt < RETRY_LIMIT ? rateLimitWaitMs(text, attempt) : null;
      if (wait === null || stats.waitedMs + wait > RETRY_BUDGET_MS) {
        const err = new Error(`gh command failed: gh ${ghArgs.join(' ')}\n${text}`);
        err.cause = error;
        throw err;
      }
      console.error(`WARN: gh rate-limited; retrying in ${Math.ceil(wait / 1000)}s`);
      stats.retries += 1;
      stats.waitedMs += wait;
      sleepSync(wait);
    }
  }
}

const SEARCH_LIMIT = 100;

/** Issues untouched for the historical window hold no comment that can still be stale. */
export function needsCommentFetch(issue, now = new Date(), historicalMs = HISTORICAL_MS) {
  const updated = Date.parse(issue?.updatedAt);
  if (!Number.isFinite(updated)) return true;
  return now.getTime() - updated < historicalMs;
}

function searchOpenIssues(repo, phrase, stats) {
  const output = runGh([
    'search',
    'issues',
    '--repo',
    repo,
    '--state',
    'open',
    '--limit',
    String(SEARCH_LIMIT),
    '--json',
    'number,title,updatedAt',
    phrase,
  ], stats);
  const hits = JSON.parse(output || '[]');
  if (hits.length >= SEARCH_LIMIT) {
    console.error(
      `WARN: issue search truncated at ${SEARCH_LIMIT} for ${JSON.stringify(phrase)}`,
    );
  }
  return hits;
}

function fetchComments(repo, issueNumber, stats) {
  const comments = [];
  for (let page = 1; page <= MAX_COMMENT_PAGES; page += 1) {
    const output = runGh([
      'api',
      `repos/${repo}/issues/${issueNumber}/comments?per_page=${COMMENTS_PER_PAGE}&page=${page}`,
    ], stats);
    const batch = JSON.parse(output || '[]');
    comments.push(...batch);
    if (batch.length < COMMENTS_PER_PAGE) break;
    if (page === MAX_COMMENT_PAGES) {
      console.error(`WARN: #${issueNumber} comments truncated at ${MAX_COMMENT_PAGES} pages`);
    }
  }
  return comments.map((comment) => ({
    id: comment.id,
    body: comment.body || '',
    createdAt: comment.created_at,
    source: 'issue',
  }));
}

function postComment(repo, issueNumber, body, stats) {
  runGh(['issue', 'comment', String(issueNumber), '--repo', repo, '--body', body], stats);
}

function collectCandidateIssues(repo, stats) {
  const seen = new Map();
  for (const phrase of Object.keys(REQUEST_EVENTS)) {
    for (const issue of searchOpenIssues(repo, `"${phrase}"`, stats)) {
      seen.set(issue.number, issue);
    }
  }
  return [...seen.values()].sort(
    (a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0),
  );
}

// Candidates are newest-updated first, so a run that reaches the call cap leaves the
// oldest for the next run. A multi-page comment list may pass the cap by its extra pages.
function runScan(
  repo,
  { apply = false, maxPosts = DEFAULT_MAX_POSTS, maxCalls = DEFAULT_MAX_CALLS, now = new Date() } = {},
) {
  const stats = createStats(maxCalls);
  const issues = collectCandidateIssues(repo, stats);
  const allFindings = [];
  let posted = 0;
  let skippedOverBudget = 0;
  let skippedHistorical = 0;
  let fetched = 0;
  for (const issue of issues) {
    if (!needsCommentFetch(issue, now)) {
      skippedHistorical += 1;
      continue;
    }
    if (stats.calls + 1 > maxCalls) {
      skippedOverBudget += 1;
      continue;
    }
    fetched += 1;
    const comments = fetchComments(repo, issue.number, stats);
    const findings = evaluateStaleCommunication(comments, {
      now,
      issueNumber: issue.number,
    });
    allFindings.push(...findings.map((finding) => ({ ...finding, title: issue.title })));
    if (!apply) continue;
    for (const finding of findings) {
      if (finding.status !== 'stale') continue;
      if (posted >= maxPosts) break;
      postComment(
        repo,
        issue.number,
        renderExceptionComment({
          issueNumber: issue.number,
          event: finding.event,
          sourceCommentId: finding.sourceCommentId,
          exceptionId: finding.exceptionId,
        }),
        stats,
      );
      posted += 1;
      finding.posted = true;
    }
  }
  if (skippedOverBudget > 0) {
    console.error(`WARN: call cap ${maxCalls} reached; ${skippedOverBudget} candidate(s) left for the next run`);
  }
  return {
    issues: issues.length,
    fetched,
    skippedHistorical,
    skippedOverBudget,
    findings: allFindings,
    posted,
    stats,
  };
}

export function summarizeCalls({ stats, issues, fetched, skippedHistorical, skippedOverBudget }) {
  return (
    `GitHub API calls this run: ${stats.calls} (cap ${stats.maxCalls}, ${stats.retries} retries); ` +
    `${issues} candidates, ${fetched} fetched, ${skippedHistorical} historical skipped, ` +
    `${skippedOverBudget} left for next run.`
  );
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function isoMinutesAgo(minutes, now) {
  return new Date(now.getTime() - minutes * 60 * 1000).toISOString();
}

function runSelfTest() {
  const now = new Date('2026-08-18T16:00:00.000Z');
  const issueNumber = 3188;

  const resolved = evaluateStaleCommunication(
    [
      {
        id: 1,
        createdAt: isoMinutesAgo(20, now),
        body: '## COLLABORATION REQUEST\nTarget: Cursor',
      },
      {
        id: 2,
        createdAt: isoMinutesAgo(15, now),
        body: '## COLLABORATION ACKNOWLEDGED\nAccepted scope: inspect only',
      },
    ],
    { now, issueNumber },
  );
  assert(resolved.some((row) => row.status === 'resolved'), 'request+ack should resolve');

  const stacked = evaluateStaleCommunication(
    [
      {
        id: 3,
        createdAt: isoMinutesAgo(30, now),
        body: '## COLLABORATION REQUEST\nTarget: Cursor first',
      },
      {
        id: 4,
        createdAt: isoMinutesAgo(20, now),
        body: '## COLLABORATION REQUEST\nTarget: Cursor second',
      },
      {
        id: 5,
        createdAt: isoMinutesAgo(15, now),
        body: '## COLLABORATION ACKNOWLEDGED\nAccepted scope: second only',
      },
    ],
    { now, issueNumber },
  );
  assert(
    stacked.some((row) => row.sourceCommentId === '4' && row.status === 'resolved'),
    'later request consumes the ack',
  );
  assert(
    stacked.some((row) => row.sourceCommentId === '3' && row.status === 'stale'),
    'earlier unmatched request remains stale',
  );

  const stale = evaluateStaleCommunication(
    [
      {
        id: 10,
        createdAt: isoMinutesAgo(20, now),
        body: '## COLLABORATION REQUEST\nTarget: Cursor',
      },
    ],
    { now, issueNumber },
  );
  assert(stale.some((row) => row.status === 'stale' && row.event === 'COLLABORATION REQUEST'), 'unacked request is stale');

  const pending = evaluateStaleCommunication(
    [
      {
        id: 11,
        createdAt: isoMinutesAgo(2, now),
        body: '## PR REVIEW REQUEST\nPR: #1',
      },
    ],
    { now, issueNumber },
  );
  assert(pending.some((row) => row.status === 'pending_not_stale'), 'fresh PR REVIEW REQUEST is not stale');

  const problem = evaluateStaleCommunication(
    [
      {
        id: 12,
        createdAt: isoMinutesAgo(30, now),
        body: '## PROBLEM FOUND\nConflict on allowlist',
      },
    ],
    { now, issueNumber },
  );
  assert(problem.some((row) => row.status === 'stale' && row.event === 'PROBLEM FOUND'), 'PROBLEM FOUND without GUIDANCE is stale');

  const problemAnswered = evaluateStaleCommunication(
    [
      {
        id: 12,
        createdAt: isoMinutesAgo(30, now),
        body: '## PROBLEM FOUND\nConflict on allowlist',
      },
      {
        id: 13,
        createdAt: isoMinutesAgo(20, now),
        body: '## GUIDANCE\nStay on allowlist',
      },
    ],
    { now, issueNumber },
  );
  assert(problemAnswered.some((row) => row.status === 'resolved'), 'PROBLEM FOUND + GUIDANCE resolves');

  const handoff = evaluateStaleCommunication(
    [
      {
        id: 20,
        createdAt: isoMinutesAgo(40, now),
        body: '## IMPLEMENTATION HANDOFF\nPR ready',
      },
    ],
    { now, issueNumber },
  );
  assert(
    handoff.some((row) => row.status === 'stale' && row.event === 'IMPLEMENTATION HANDOFF'),
    'handoff without disposition is stale',
  );

  const id = exceptionId(issueNumber, 30);
  const deduped = evaluateStaleCommunication(
    [
      {
        id: 30,
        createdAt: isoMinutesAgo(40, now),
        body: '## COLLABORATION REQUEST\nTarget: PMO Admin',
      },
      {
        id: 31,
        createdAt: isoMinutesAgo(10, now),
        body: renderExceptionComment({
          issueNumber,
          event: 'COLLABORATION REQUEST',
          sourceCommentId: '30',
          exceptionId: id,
        }),
      },
    ],
    { now, issueNumber },
  );
  assert(deduped.some((row) => row.status === 'already_surfaced'), 'existing exception marker must dedupe');

  const protectedFinding = evaluateStaleCommunication(
    [
      {
        id: 40,
        createdAt: isoMinutesAgo(40, now),
        body: '## COLLABORATION REQUEST\nTarget: Product Authority\nNeed a cost and Production decision.',
      },
    ],
    { now, issueNumber },
  );
  assert(
    protectedFinding.some((row) => row.status === 'protected_escalation'),
    'Product Authority protected decision is not stale agent communication',
  );

  const prOnly = evaluateStaleCommunication(
    [
      {
        id: 'pr-1',
        createdAt: isoMinutesAgo(40, now),
        source: 'pr',
        body: '## COLLABORATION REQUEST\nPlease ack',
      },
    ],
    { now, issueNumber },
  );
  assert(
    prOnly.some((row) => row.status === 'pr_not_routing_authority'),
    'PR comments are not source-Issue routing authority',
  );

  const proseMention = evaluateStaleCommunication(
    [
      {
        id: 50,
        createdAt: isoMinutesAgo(40, now),
        body: '## Findings\nPolicy already uses COLLABORATION REQUEST vocabulary.',
      },
    ],
    { now, issueNumber },
  );
  assert(proseMention.length === 0, 'vocabulary mentions are not events');

  assert(mayClaimUnrelatedWork({ pendingRequired: false }).allowed, 'no pending allows claim');
  assert(
    mayClaimUnrelatedWork({ pendingRequired: true, nextIsOpsInterrupt: true }).allowed,
    'ops interrupt may proceed',
  );
  assert(
    mayClaimUnrelatedWork({ pendingRequired: true, pendingOnSameIssue: true }).allowed,
    'same-issue ack work may proceed',
  );
  assert(
    !mayClaimUnrelatedWork({ pendingRequired: true }).allowed,
    'unrelated claim is blocked pending ack',
  );

  let refused = false;
  try {
    resolveRepo('octocat/hello-world');
  } catch {
    refused = true;
  }
  assert(refused, 'non-LGFC repo must be refused');
  assert(resolveRepo(DEFAULT_LGFC_REPO) === DEFAULT_LGFC_REPO, 'live LGFC repo is allowed');

  assert(needsCommentFetch({ updatedAt: isoMinutesAgo(60, now) }, now), 'recently updated Issue is fetched');
  assert(
    !needsCommentFetch({ updatedAt: isoMinutesAgo(15 * 24 * 60, now) }, now),
    'Issue untouched past the historical window is skipped',
  );
  assert(needsCommentFetch({}, now), 'missing updatedAt is fetched, not skipped');

  assert(
    rateLimitWaitMs('HTTP 403: API rate limit exceeded for installation', 0) === 1000,
    '403 rate limit retries with backoff',
  );
  assert(rateLimitWaitMs('HTTP 429: Too Many Requests', 2) === 4000, '429 backs off exponentially');
  assert(rateLimitWaitMs('HTTP 429\nretry-after: 30', 0) === 30000, 'retry-after is honoured');
  assert(rateLimitWaitMs('HTTP 429\nretry-after: 3600', 0) === null, 'waits past the cap are not retried');
  assert(rateLimitWaitMs('HTTP 403: Resource not accessible by integration', 0) === null, 'plain 403 is not retried');
  assert(rateLimitWaitMs('HTTP 404: Not Found', 0) === null, '404 is not retried');

  const summary = summarizeCalls({
    stats: { calls: 12, maxCalls: DEFAULT_MAX_CALLS, retries: 1 },
    issues: 42,
    fetched: 8,
    skippedHistorical: 34,
    skippedOverBudget: 0,
  });
  assert(summary.includes(`12 (cap ${DEFAULT_MAX_CALLS}, 1 retries)`), 'call summary records calls, cap and retries');

  console.log('detect-stale-communication self-test PASS');
}

function main() {
  const mode = getArg('mode', 'self-test');
  if (mode === 'self-test') {
    runSelfTest();
    return;
  }

  const repo = resolveRepo(getArg('repo', DEFAULT_LGFC_REPO));
  const maxPosts = Number(getArg('max-posts', String(DEFAULT_MAX_POSTS)));
  if (!Number.isFinite(maxPosts) || maxPosts < 0 || maxPosts > 10) {
    fail('--max-posts must be 0–10');
  }
  const maxCalls = Number(getArg('max-calls', String(DEFAULT_MAX_CALLS)));
  if (!Number.isInteger(maxCalls) || maxCalls < 5 || maxCalls > 500) {
    fail('--max-calls must be an integer 5–500');
  }

  if (mode === 'scan' || mode === 'apply') {
    const result = runScan(repo, { apply: mode === 'apply', maxPosts, maxCalls });
    const stale = result.findings.filter((row) => row.status === 'stale');
    console.log(
      JSON.stringify(
        {
          repo,
          mode,
          issuesScanned: result.issues,
          issuesFetched: result.fetched,
          skippedHistorical: result.skippedHistorical,
          skippedOverBudget: result.skippedOverBudget,
          apiCalls: result.stats.calls,
          apiCallCap: result.stats.maxCalls,
          apiRetries: result.stats.retries,
          findings: result.findings.length,
          stale: stale.length,
          posted: result.posted,
          staleIssues: stale.map((row) => `#${row.issueNumber}:${row.event}`),
        },
        null,
        2,
      ),
    );
    const summary = summarizeCalls(result);
    console.log(summary);
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
    }
    return;
  }

  fail(`Unknown --mode=${mode}. Use self-test, scan, or apply.`);
}

const invokedPath = process.argv[1]
  ? fileURLToPath(import.meta.url) === process.argv[1] ||
    process.argv[1].endsWith('detect-stale-communication.mjs')
  : false;
if (invokedPath) {
  main();
}
