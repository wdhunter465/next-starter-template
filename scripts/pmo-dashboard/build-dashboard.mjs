#!/usr/bin/env node
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { applyReportNav } from './report-nav.mjs';
import { generateScorecardPage } from './build-scorecard-page.mjs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  analyzeQueueLabels,
  isPeerEngineeringPreparation,
  isStandaloneOperationsIssue
} from './queue-label-contract.mjs';
import { buildTeamQueueCounts, isProjectChild } from './team-queue-counts.mjs';
import { buildQueueWorklist } from './queue-worklist.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OWNER = process.env.GITHUB_REPOSITORY_OWNER || 'wdhunter465';
const REPO = (process.env.GITHUB_REPOSITORY || 'wdhunter465/next-starter-template').split('/')[1];
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
const OUT_DIR = process.env.PMO_DASHBOARD_OUT_DIR || 'site/pmo-dashboard';
const API = process.env.GITHUB_API_URL || 'https://api.github.com';
// API spend cap (#6152): closed-Issue history is re-paged in full at most once per refresh window;
// between full reads only closed Issues updated since the cached snapshot are fetched.
const CLOSED_CACHE = process.env.PMO_DASHBOARD_CLOSED_CACHE;
const STATS_PATH = process.env.PMO_DASHBOARD_API_STATS;
const CLOSED_FULL_REFRESH_HOURS = Number(process.env.PMO_DASHBOARD_CLOSED_FULL_REFRESH_HOURS || 24);
const CLOSED_SNAPSHOT_VERSION = 1;
const SINCE_OVERLAP_MS = 10 * 60 * 1000;
const RATE_LIMIT_RETRIES = 3;
const RATE_LIMIT_MAX_WAIT_MS = 120 * 1000;
const SNAPSHOT_FIELDS = ['number', 'title', 'body', 'state', 'labels', 'html_url', 'closed_at', 'updated_at', 'assignees'];

export const apiStats = {
  calls: 0,
  retries: 0,
  pages: { open: 0, closed: 0 },
  closedMode: 'fixture',
  closedSnapshotAgeHours: null,
  rateLimitRemaining: null
};

const TITLE_PREFIXES = [
  { pattern: /^PROGRAM CANDIDATE:\s*/i, type: 'program-candidate' },
  { pattern: /^STRATEGY REVIEW:\s*/i, type: 'strategy-review' },
  { pattern: /^STRATEGY:\s*/i, type: 'strategy' },
  { pattern: /^PROGRAM:\s*/i, type: 'program' },
  { pattern: /^PROJECT:\s*/i, type: 'project' }
];
const CHILD_PROJECT_PATTERN = /^PROJECT:\s*(\d+):(\d+)\s*\|\s*(.+)$/i;
const LIFECYCLE_LABELS = new Set(['pmo:pipeline', 'pmo:active', 'pmo:closed']);
const LIFECYCLE_FROM_LABEL = {
  'pmo:pipeline': 'pipeline',
  'pmo:active': 'active',
  'pmo:closed': 'closed'
};
const STAGE_ORDER = [
  'pmo:stage:idea',
  'pmo:stage:design-needed',
  'pmo:stage:design-ready',
  'pmo:stage:sandbox-testing',
  'pmo:stage:sandbox-completed',
  'pmo:stage:development-testing',
  'pmo:stage:development-completed',
  'pmo:stage:launch-packet-needed',
  'pmo:stage:launch-packet-ready',
  'pmo:stage:graduation-candidate',
  'pmo:stage:initial-idea',
  'pmo:stage:drafted-design',
  'pmo:stage:pending-launch-packet'
];
const STAGE_DISPLAY = {
  'pmo:stage:idea': 'Idea',
  'pmo:stage:design-needed': 'Design Needed',
  'pmo:stage:design-ready': 'Design Ready',
  'pmo:stage:sandbox-testing': 'Sandbox Testing',
  'pmo:stage:sandbox-completed': 'Sandbox Completed',
  'pmo:stage:development-testing': 'Development Testing',
  'pmo:stage:development-completed': 'Development Completed',
  'pmo:stage:launch-packet-needed': 'Launch Packet Needed',
  'pmo:stage:launch-packet-ready': 'Launch Packet Ready',
  'pmo:stage:graduation-candidate': 'Graduation Candidate',
  'pmo:stage:initial-idea': 'Initial Idea',
  'pmo:stage:drafted-design': 'Drafted Design',
  'pmo:stage:pending-launch-packet': 'Pending Launch Packet'
};
const PARENT_REF_PATTERN = /^\s*(?:[-*]\s*)?(?:Parent(?:\s+(?:program|project|issue))?)\s*:\s*#?(\d+)\b/im;

/** Canonical agent:* label → display name for dashboard reporting. */
const AGENT_DISPLAY = {
  claude: 'Claude',
  cursor: 'Cursor',
  grok: 'Grok',
  'grok-bot': 'Grok Bot',
  jules: 'Jules',
  chatgpt: 'ChatGPT',
  chat: 'ChatGPT',
  work: 'Work',
  codex: 'Codex',
  copilot: 'Copilot',
  cloudflareai: 'Cloudflare AI'
};

/**
 * Milliseconds to wait before retrying a rate-limited response, or null when it is not a rate limit.
 * Primary limit: wait until x-ratelimit-reset. Secondary limit: retry-after, else exponential backoff.
 */
export function rateLimitWaitMs({ status, headers, bodyText = '', attempt = 0, nowMs = Date.now() }) {
  const remaining = headers.get('x-ratelimit-remaining');
  const isRateLimit = status === 429 || (status === 403 && (remaining === '0' || /rate limit/i.test(bodyText)));
  if (!isRateLimit) return null;
  const retryAfter = Number(headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
  const reset = Number(headers.get('x-ratelimit-reset'));
  if (remaining === '0' && Number.isFinite(reset) && reset > 0) return Math.max(0, reset * 1000 - nowMs) + 1000;
  return 5000 * 2 ** attempt;
}

export async function github(pathname, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'pmo-dashboard-generator' };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetchImpl(`${API}${pathname}`, { headers });
    apiStats.calls += 1;
    const remaining = res.headers.get('x-ratelimit-remaining');
    if (remaining != null) apiStats.rateLimitRemaining = Number(remaining);
    if (res.ok) return { data: await res.json(), headers: res.headers };
    const bodyText = await res.text();
    const waitMs = rateLimitWaitMs({ status: res.status, headers: res.headers, bodyText, attempt });
    if (waitMs == null || attempt >= RATE_LIMIT_RETRIES || waitMs > RATE_LIMIT_MAX_WAIT_MS) {
      throw new Error(`GitHub API ${res.status} for ${pathname}: ${bodyText}`);
    }
    apiStats.retries += 1;
    console.warn(`GitHub API ${res.status} rate limit for ${pathname}; retry ${attempt + 1} in ${Math.ceil(waitMs / 1000)}s`);
    await sleep(waitMs);
  }
}

function nextLinkPath(linkHeader) {
  const match = linkHeader?.match(/<([^>]+)>;\s*rel="next"/);
  if (!match) return null;
  const next = new URL(match[1]);
  return `${next.pathname}${next.search}`;
}

async function fetchIssuesForState(issueState, since = null) {
  const all = [];
  let pathname = `/repos/${OWNER}/${REPO}/issues?state=${issueState}&per_page=100${since ? `&since=${encodeURIComponent(since)}` : ''}`;
  for (;;) {
    const { data: batch, headers } = await github(pathname);
    apiStats.pages[issueState] += 1;
    all.push(...batch.filter((issue) => !issue.pull_request));
    const nextPath = nextLinkPath(headers.get('link'));
    if (!nextPath) break;
    pathname = nextPath;
  }
  return all;
}

function snapshotIssue(issue) {
  const kept = Object.fromEntries(SNAPSHOT_FIELDS.filter((key) => key in issue).map((key) => [key, issue[key]]));
  kept.labels = labels(issue).map((name) => ({ name }));
  kept.assignees = (issue.assignees || []).map((assignee) => ({ login: assignee.login }));
  return kept;
}

/**
 * Closed set = snapshot, overwritten by the closed-since delta, minus anything now open (reopened).
 */
export function mergeClosedIssues(snapshotIssues, deltaIssues, openIssues) {
  const byNumber = new Map(snapshotIssues.map((issue) => [issue.number, issue]));
  for (const issue of deltaIssues) {
    if (issue.state === 'closed') byNumber.set(issue.number, issue);
    else byNumber.delete(issue.number);
  }
  for (const issue of openIssues) byNumber.delete(issue.number);
  return [...byNumber.values()].sort((a, b) => b.number - a.number);
}

export function usableSnapshot(snapshot, { nowMs = Date.now(), maxAgeHours = CLOSED_FULL_REFRESH_HOURS } = {}) {
  if (!snapshot || snapshot.version !== CLOSED_SNAPSHOT_VERSION || !Array.isArray(snapshot.issues)) return null;
  const fetchedMs = Date.parse(snapshot.fetchedAt);
  if (!Number.isFinite(fetchedMs) || fetchedMs > nowMs) return null;
  const ageHours = (nowMs - fetchedMs) / 3_600_000;
  return ageHours < maxAgeHours ? { ...snapshot, ageHours } : null;
}

async function readSnapshot(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function fetchClosedIssues(openIssues) {
  if (!CLOSED_CACHE) {
    apiStats.closedMode = 'full-uncached';
    return fetchIssuesForState('closed');
  }
  const snapshot = usableSnapshot(await readSnapshot(CLOSED_CACHE));
  if (snapshot) {
    apiStats.closedMode = 'incremental';
    apiStats.closedSnapshotAgeHours = Number(snapshot.ageHours.toFixed(2));
    const since = new Date(Date.parse(snapshot.fetchedAt) - SINCE_OVERLAP_MS).toISOString();
    const delta = await fetchIssuesForState('closed', since);
    return mergeClosedIssues(snapshot.issues, delta, openIssues);
  }
  apiStats.closedMode = 'full';
  const fetchedAt = new Date().toISOString();
  const closed = await fetchIssuesForState('closed');
  await mkdir(path.dirname(CLOSED_CACHE), { recursive: true });
  await writeFile(CLOSED_CACHE, JSON.stringify({ version: CLOSED_SNAPSHOT_VERSION, fetchedAt, issues: closed.map(snapshotIssue) }));
  return closed;
}

async function fetchIssues(state) {
  if (process.env.PMO_DASHBOARD_ISSUES_FIXTURE) {
    const fixture = JSON.parse(await readFile(process.env.PMO_DASHBOARD_ISSUES_FIXTURE, 'utf8'));
    return fixture.filter((issue) => !issue.pull_request && (state === 'all' || issue.state === state));
  }
  if (state === 'all') {
    const open = await fetchIssuesForState('open');
    return [...open, ...await fetchClosedIssues(open)];
  }
  return fetchIssuesForState(state);
}

function field(body, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = (body || '').match(new RegExp(`^\\s*${escaped}\\s*:\\s*(.+?)\\s*$`, 'im'));
  return match ? match[1].trim() : null;
}

function labels(issue) {
  return (issue.labels || []).map((label) => (typeof label === 'string' ? label : label.name));
}

function isPmoTracked(issue) {
  return labels(issue).some((label) => label.toLowerCase() === 'pmo');
}

function hasTaskLabel(issue) {
  return labels(issue).some((label) => label.toLowerCase() === 'pmo:task');
}

function titleType(title) {
  if (!title) return null;
  for (const { pattern, type } of TITLE_PREFIXES) {
    if (pattern.test(title)) return type;
  }
  return null;
}

function parseChildProject(title) {
  const match = title?.match(CHILD_PROJECT_PATTERN);
  if (!match) return null;
  return {
    parentProgramIssue: Number(match[1]),
    sequence: Number(match[2]),
    displayTitle: decodeBasicHtmlEntities(match[3].trim())
  };
}

function decodeBasicHtmlEntities(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function cleanName(title) {
  for (const { pattern } of TITLE_PREFIXES) {
    if (pattern.test(title)) return decodeBasicHtmlEntities(title.replace(pattern, '').trim());
  }
  return decodeBasicHtmlEntities((title || '').trim());
}

function displayName(issue) {
  return parseChildProject(issue.title)?.displayTitle || cleanName(issue.title);
}

function parseParentReference(issue) {
  const match = (issue.body || '').match(PARENT_REF_PATTERN);
  if (match) return Number(match[1]);
  return parseChildProject(issue.title)?.parentProgramIssue || null;
}

/**
 * Canonical current agent ownership from live machine-readable labels.
 * - exactly one agent:* → normalized display name
 * - zero agent:* → Unassigned (body Owner / Agent and legacy owner:* must not invent ownership)
 * - more than one agent:* → data-quality condition string (do not silently choose)
 * Stale Issue-body "Owner / Agent:" never overrides agent:* labels.
 */
function normalizeAgentDisplay(agentKey) {
  const key = String(agentKey || '').trim().toLowerCase();
  if (!key) return null;
  if (AGENT_DISPLAY[key]) return AGENT_DISPLAY[key];
  // Unknown agent ids: title-case each segment and replace -/_ with spaces
  // (e.g. my-agent_id → My Agent Id).
  return key.replace(/(^|[-_])([a-z])/g, (_, sep, ch) => (sep ? ` ${ch.toUpperCase()}` : ch.toUpperCase()));
}

function owner(issue) {
  const issueLabels = labels(issue);
  const agentLabels = issueLabels.filter((label) => /^agent:/i.test(label));
  if (agentLabels.length === 1) {
    const key = agentLabels[0].replace(/^agent:/i, '');
    return normalizeAgentDisplay(key) || key;
  }
  if (agentLabels.length > 1) {
    return `Conflicting agent ownership: ${agentLabels.join(', ')}`;
  }
  // No agent:* label: report Unassigned. Do not let stale body text or legacy
  // owner:* / assignees invent current ownership over the empty claim state.
  // (Legacy owner:* remains available only as secondary signal when product
  // later re-enables fallback; issue #3615 requires agent:* as sole canonical.)
  void field(issue.body, 'Owner / Agent');
  void issueLabels.find((label) => label.startsWith('owner:'));
  void issue.assignees;
  return 'Unassigned';
}

function isPlaceholderDescription(value) {
  if (!value) return true;
  const trimmed = value.trim();
  return /^<[^>]+>$/.test(trimmed) || /^tbd$/i.test(trimmed);
}

function description(issue) {
  for (const name of ['Program Description', 'Project Description']) {
    const value = field(issue.body, name);
    if (value && !isPlaceholderDescription(value)) return value;
  }
  const purpose = field(issue.body, 'Purpose');
  if (purpose && !isPlaceholderDescription(purpose)) return purpose;
  const line = (issue.body || '').split('\n').find((entry) => entry.trim() && !entry.trim().startsWith('#'));
  return line?.trim() && !isPlaceholderDescription(line.trim()) ? line.trim() : '';
}

async function loadExcludedIssueNumbers() {
  try {
    const inventory = JSON.parse(await readFile(path.join(__dirname, 'pmo-tracked-inventory.json'), 'utf8'));
    return new Set((inventory.excluded || []).map((item) => item.issueNumber));
  } catch {
    return new Set();
  }
}

function analyzeLifecycle(issue) {
  const issueLabels = labels(issue);
  const lifecycleLabels = issueLabels.filter((label) => LIFECYCLE_LABELS.has(label));
  const errors = [];
  const remediation = [];
  if (lifecycleLabels.length === 0) {
    errors.push('missing lifecycle label');
    remediation.push('Add exactly one of pmo:pipeline, pmo:active, or pmo:closed');
  } else if (lifecycleLabels.length > 1) {
    errors.push(`conflicting lifecycle labels: ${lifecycleLabels.join(', ')}`);
    remediation.push('Keep exactly one lifecycle label');
  }
  const lifecycle = lifecycleLabels.length === 1 ? LIFECYCLE_FROM_LABEL[lifecycleLabels[0]] : null;
  if (issue.state === 'closed' && lifecycle !== 'closed') {
    errors.push('closed GitHub issue is not reconciled to pmo:closed');
    remediation.push('Add pmo:closed and remove other lifecycle labels');
  }
  if (issue.state === 'open' && lifecycle === 'closed') {
    errors.push('open GitHub issue carries pmo:closed');
    remediation.push('Close the GitHub issue or replace pmo:closed with pmo:pipeline or pmo:active');
  }
  return { lifecycle, errors, remediation };
}

function analyzeStage(issue, lifecycle, queueRole) {
  const stageLabels = labels(issue).filter((label) => label.startsWith('pmo:stage:'));
  const errors = [];
  const remediation = [];
  if (queueRole === 'task') {
    if (stageLabels.length) {
      errors.push(`project child carries Pipeline stage label(s): ${stageLabels.join(', ')}`);
      remediation.push('Remove Pipeline stage labels from project children');
    }
    return { pipelineStageLabel: null, pipelineStageDisplay: null, stageOrder: null, errors, remediation };
  }
  if (lifecycle !== 'pipeline') {
    if (stageLabels.length) {
      errors.push(`non-Pipeline issue carries stage label(s): ${stageLabels.join(', ')}`);
      remediation.push('Remove Pipeline stage labels outside the Pipeline lifecycle');
    }
    return { pipelineStageLabel: null, pipelineStageDisplay: null, stageOrder: null, errors, remediation };
  }
  const accepted = stageLabels.filter((label) => STAGE_DISPLAY[label]);
  if (stageLabels.length === 0) {
    errors.push('missing pipeline-stage label');
    remediation.push(`Add exactly one stage label: ${STAGE_ORDER.join(', ')}`);
  } else if (accepted.length !== 1 || stageLabels.length !== 1) {
    errors.push(`invalid pipeline-stage label(s): ${stageLabels.join(', ')}`);
    remediation.push('Keep exactly one supported pmo:stage:* label');
  }
  const pipelineStageLabel = accepted.length === 1 && stageLabels.length === 1 ? accepted[0] : null;
  return {
    pipelineStageLabel,
    pipelineStageDisplay: pipelineStageLabel ? STAGE_DISPLAY[pipelineStageLabel] : null,
    stageOrder: pipelineStageLabel ? STAGE_ORDER.indexOf(pipelineStageLabel) : null,
    errors,
    remediation
  };
}

function classifyTrackedIssue(issue, byNumber) {
  const errors = [];
  const remediation = [];
  const issueLabels = labels(issue);
  const type = titleType(issue.title);
  const explicitTask = hasTaskLabel(issue);
  const childMeta = parseChildProject(issue.title);
  const parentIssueNumber = parseParentReference(issue);
  let role = explicitTask ? 'task' : 'portfolio';

  if (!issue.number) {
    errors.push('missing issue identity');
    remediation.push('Ensure the GitHub issue number is present in generated output');
  }
  if (!issue.html_url) {
    errors.push('missing issue URL');
    remediation.push('Ensure the GitHub issue URL is present in generated output');
  }

  if (explicitTask) {
    if (!parentIssueNumber) {
      errors.push('task is missing a valid parent reference');
      remediation.push('Add a Parent / Parent program / Parent project body field referencing #<parentIssue>');
    } else {
      const parent = byNumber.get(parentIssueNumber);
      if (!parent || !isPmoTracked(parent)) {
        errors.push(`task parent #${parentIssueNumber} is missing or not PMO-tracked`);
        remediation.push('Point the task parent reference at a portfolio program/project issue');
      } else if (hasTaskLabel(parent)) {
        errors.push(`task parent #${parentIssueNumber} is itself a pmo:task`);
        remediation.push('Point the task parent reference at a portfolio program/project issue');
      }
    }
  } else if (!type) {
    role = 'unsupported';
    errors.push('unsupported or contradictory PMO classification');
    remediation.push('Use a supported portfolio title prefix, or mark genuine tasks with pmo:task and a valid parent');
  }

  const life = analyzeLifecycle(issue);
  errors.push(...life.errors);
  remediation.push(...life.remediation);

  const queueRole = explicitTask || childMeta ? 'task' : role;
  const queue = analyzeQueueLabels({ labels: issueLabels, lifecycle: life.lifecycle, role: queueRole });
  errors.push(...queue.errors);
  remediation.push(...queue.remediation);

  const stage = analyzeStage(issue, life.lifecycle, queueRole);
  errors.push(...stage.errors);
  remediation.push(...stage.remediation);

  const hasDataQualityDefects = errors.length > 0;
  return {
    role,
    type,
    childMeta,
    parentIssueNumber,
    lifecycle: life.lifecycle,
    rawLifecycle: life.lifecycle,
    teamLabel: queue.teamLabel,
    priorityLabel: queue.priorityLabel,
    priorityDisplay: queue.priorityDisplay,
    pipelineStageLabel: stage.pipelineStageLabel,
    pipelineStageDisplay: stage.pipelineStageDisplay,
    stageOrder: stage.stageOrder,
    dataQualityErrors: [...new Set(errors)],
    requiredRemediation: [...new Set(remediation)],
    hasDataQualityDefects,
    labels: issueLabels
  };
}

function statusForRow(classification) {
  if (classification.lifecycle === 'active') return 'Active';
  if (classification.lifecycle === 'closed') return 'Completed';
  if (classification.lifecycle === 'pipeline') return classification.pipelineStageDisplay || 'Pipeline';
  return 'Unclassified';
}

function isCurrentBookOpen(issue, classification) {
  return issue.state === 'open'
    && classification.role === 'portfolio'
    && (classification.lifecycle === 'active' || classification.lifecycle === 'pipeline');
}

function buildTaskIndex(classifications) {
  const tasksByParent = new Map();
  for (const entry of classifications.values()) {
    if (entry.role !== 'task' || !entry.parentIssueNumber) continue;
    const parent = entry.parentIssueNumber;
    if (!tasksByParent.has(parent)) tasksByParent.set(parent, []);
    tasksByParent.get(parent).push(entry);
  }
  for (const tasks of tasksByParent.values()) tasks.sort((a, b) => a.issue.number - b.issue.number);
  return tasksByParent;
}

function isTaskCompleted(task) {
  return task.issue?.state === 'closed';
}

function taskAccountingFor(parentNumber, tasksByParent) {
  const tasks = tasksByParent.get(parentNumber) || [];
  const declaredTaskIssueNumbers = tasks.map((task) => task.issue.number);
  const completedTaskIssueNumbers = tasks
    .filter((task) => isTaskCompleted(task))
    .map((task) => task.issue.number);
  return {
    parentIssueNumber: parentNumber,
    declaredTaskIssueNumbers,
    missingTaskIssueNumbers: [],
    completedTaskIssueNumbers,
    taskCount: declaredTaskIssueNumbers.length,
    tasksCompleted: completedTaskIssueNumbers.length
  };
}

function linkedTaskDataQuality(parentNumber, tasksByParent) {
  return (tasksByParent.get(parentNumber) || [])
    // #5241: a closed task is finished work; its label defects are repaired where they occur (#4496), not listed.
    .filter((task) => task.hasDataQualityDefects && task.issue.state !== 'closed')
    .map((task) => ({
      issueNumber: task.issue.number,
      issueUrl: task.issue.html_url,
      dataQualityErrors: task.dataQualityErrors,
      requiredRemediation: task.requiredRemediation
    }));
}

function buildRow(entry, tasksByParent) {
  const { issue, classification } = entry;
  const accounting = taskAccountingFor(issue.number, tasksByParent);
  const percentComplete = accounting.taskCount > 0
    ? Math.round((accounting.tasksCompleted / accounting.taskCount) * 100)
    : null;
  const linkedTaskDefects = linkedTaskDataQuality(issue.number, tasksByParent);
  return {
    type: classification.type,
    name: displayName(issue),
    title: displayName(issue),
    issueNumber: issue.number,
    issueUrl: issue.html_url,
    labels: classification.labels,
    lifecycle: classification.lifecycle,
    teamLabel: classification.teamLabel,
    priorityLabel: classification.priorityLabel,
    priorityDisplay: classification.priorityDisplay,
    priority: classification.priorityDisplay,
    pipelineStageLabel: classification.pipelineStageLabel,
    pipelineStageDisplay: classification.pipelineStageDisplay,
    status: statusForRow(classification),
    percentComplete,
    taskCount: accounting.taskCount,
    tasksCompleted: accounting.tasksCompleted,
    ownerAgent: owner(issue),
    description: description(issue),
    anticipatedCompletionDate: field(issue.body, 'Anticipated Completion Date') || null,
    closedAt: issue.closed_at || null,
    updatedAt: issue.updated_at || null,
    parentProgramIssue: classification.childMeta?.parentProgramIssue ?? classification.parentIssueNumber ?? null,
    childSequence: classification.childMeta?.sequence ?? null,
    dataQualityErrors: classification.dataQualityErrors,
    requiredRemediation: classification.requiredRemediation,
    hasDataQualityDefects: classification.hasDataQualityDefects || linkedTaskDefects.length > 0,
    linkedTaskDataQuality: linkedTaskDefects,
    role: classification.role,
    githubState: issue.state
  };
}

function prioritySortValue(row) {
  if (row.priorityDisplay == null || row.priorityDisplay === '') return Number.POSITIVE_INFINITY;
  const parsed = Number(row.priorityDisplay);
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

function updatedSortValue(row) {
  return row.updatedAt ? new Date(row.updatedAt).getTime() : 0;
}

function activeSort(a, b) {
  return prioritySortValue(a) - prioritySortValue(b)
    || updatedSortValue(b) - updatedSortValue(a)
    || a.name.localeCompare(b.name);
}

function pipelineSort(a, b) {
  return prioritySortValue(a) - prioritySortValue(b)
    || (a.pipelineStageLabel ? STAGE_ORDER.indexOf(a.pipelineStageLabel) : 99)
      - (b.pipelineStageLabel ? STAGE_ORDER.indexOf(b.pipelineStageLabel) : 99)
    || updatedSortValue(b) - updatedSortValue(a)
    || a.name.localeCompare(b.name);
}

function exceptionSort(a, b) {
  return (b.dataQualityErrors?.length || 0) - (a.dataQualityErrors?.length || 0)
    || updatedSortValue(b) - updatedSortValue(a)
    || a.name.localeCompare(b.name);
}

function assembleViews(entries) {
  const activeParentNumbers = new Set(
    entries
      .filter((entry) => isCurrentBookOpen(entry.issue, entry.classification)
        && entry.row.lifecycle === 'active'
        && entry.row.type === 'program')
      .map((entry) => entry.row.issueNumber)
  );
  const childrenByParent = new Map();
  for (const entry of entries) {
    if (!entry.classification.childMeta || entry.classification.role !== 'portfolio') continue;
    const parent = entry.classification.childMeta.parentProgramIssue;
    if (!activeParentNumbers.has(parent)) continue;
    if (!childrenByParent.has(parent)) childrenByParent.set(parent, []);
    childrenByParent.get(parent).push(entry);
  }
  for (const children of childrenByParent.values()) {
    children.sort((a, b) => a.classification.childMeta.sequence - b.classification.childMeta.sequence);
  }
  function attachChildren(parentEntry) {
    const children = childrenByParent.get(parentEntry.row.issueNumber) || [];
    if (children.length) parentEntry.row.children = children.map((child) => child.row);
  }
  const nestedChildNumbers = new Set(
    [...childrenByParent.values()].flatMap((children) => children.map((child) => child.row.issueNumber))
  );
  const views = { activePrograms: [], pmoPipeline: [], completedPrograms: [], incomplete: [] };
  const dataQualityExceptions = [];
  for (const entry of entries) {
    if (entry.classification.role === 'task') {
      if (!entry.classification.parentIssueNumber || !tasksCountedOnCurrentBook(entry, activeParentNumbers, entries)) {
        if (entry.classification.hasDataQualityDefects) dataQualityExceptions.push(entry.row);
      }
      continue;
    }
    if (isCurrentBookOpen(entry.issue, entry.classification)) {
      const parent = entry.classification.childMeta?.parentProgramIssue;
      if (parent && activeParentNumbers.has(parent)) continue;
      if (entry.row.type === 'program') attachChildren(entry);
      if (entry.row.lifecycle === 'active') views.activePrograms.push(entry.row);
      else views.pmoPipeline.push(entry.row);
      continue;
    }
    if (nestedChildNumbers.has(entry.row.issueNumber)) continue;
    if (entry.classification.hasDataQualityDefects) dataQualityExceptions.push(entry.row);
  }
  views.activePrograms.sort(activeSort);
  views.pmoPipeline.sort(pipelineSort);
  dataQualityExceptions.sort(exceptionSort);
  return { views, dataQualityExceptions };
}

function tasksCountedOnCurrentBook(entry, activeParentNumbers, entries) {
  const parentNumber = entry.classification.parentIssueNumber;
  if (!parentNumber) return false;
  return entries.some((candidate) => (
    candidate.issue.number === parentNumber && isCurrentBookOpen(candidate.issue, candidate.classification)
  )) || activeParentNumbers.has(parentNumber);
}

async function main() {
  const excluded = await loadExcludedIssueNumbers();
  const issues = await fetchIssues('all');
  const byNumber = new Map(issues.map((issue) => [issue.number, issue]));
  const classificationEntries = [];
  for (const issue of issues) {
    if (!isPmoTracked(issue) || excluded.has(issue.number)) continue;
    if (isStandaloneOperationsIssue(issue) || isPeerEngineeringPreparation(issue)) continue;
    classificationEntries.push({ issue, classification: classifyTrackedIssue(issue, byNumber) });
  }
  const classificationByNumber = new Map(
    classificationEntries.map((entry) => [entry.issue.number, { ...entry.classification, issue: entry.issue }])
  );
  const tasksByParent = buildTaskIndex(classificationByNumber);
  const built = [];
  const taskAccounting = [];
  for (const entry of classificationEntries) {
    const row = buildRow(entry, tasksByParent);
    built.push({ issue: entry.issue, classification: entry.classification, row });
    if (entry.classification.role === 'portfolio') {
      taskAccounting.push(taskAccountingFor(entry.issue.number, tasksByParent));
    }
  }
  for (const parentNumber of tasksByParent.keys()) {
    if (!taskAccounting.some((entry) => entry.parentIssueNumber === parentNumber)) {
      taskAccounting.push(taskAccountingFor(parentNumber, tasksByParent));
    }
  }
  const { views, dataQualityExceptions } = assembleViews(built);
  taskAccounting.sort((a, b) => a.parentIssueNumber - b.parentIssueNumber);
  let openChildCount = 0;
  let closedChildCount = 0;
  for (const issue of issues) {
    if (!isProjectChild(issue)) continue;
    if (issue.state === 'open') openChildCount += 1;
    else if (issue.state === 'closed') closedChildCount += 1;
  }
  const currentBook = {
    activeCount: views.activePrograms.length,
    pipelineCount: views.pmoPipeline.length,
    parentStandaloneCount: views.activePrograms.length + views.pmoPipeline.length,
    openChildCount,
    closedChildCount
  };
  const nestedCount = views.activePrograms.reduce((count, row) => count + (row.children?.length || 0), 0);
  const teamQueues = buildTeamQueueCounts(issues, { owner: OWNER, repo: REPO });
  const queueWorklist = buildQueueWorklist(issues, { owner: OWNER, repo: REPO });
  const data = {
    generatedAt: new Date().toISOString(),
    source: 'github-issues',
    repository: `${OWNER}/${REPO}`,
    trackingModel: 'pmo-label',
    contractVersion: 'queue-label-registry-v1',
    currentBook,
    teamQueues,
    queueWorklist,
    views,
    taskAccounting
  };
  // #5241: the metadata-defects list is no longer published. It is written only when a repair report path is
  // given, as the input for the issue-event repair check (#5242) and for the dashboard tests.
  if (process.env.PMO_DASHBOARD_REPAIR_REPORT) {
    await writeFile(
      process.env.PMO_DASHBOARD_REPAIR_REPORT,
      `${JSON.stringify({ generatedAt: data.generatedAt, dataQualityExceptions }, null, 2)}\n`
    );
  }
  await mkdir(path.join(OUT_DIR, 'assets'), { recursive: true });
  await writeFile(path.join(OUT_DIR, 'dashboard-data.json'), `${JSON.stringify(data, null, 2)}\n`);
  await writeFile(path.join(OUT_DIR, 'index.html'), applyReportNav(await readFile(path.join(__dirname, 'static/index.html'), 'utf8'), 'book'));
  await writeFile(path.join(OUT_DIR, 'queues.html'), applyReportNav(await readFile(path.join(__dirname, 'static/queues.html'), 'utf8'), 'queues'));
  await writeFile(path.join(OUT_DIR, 'worklist.html'), applyReportNav(await readFile(path.join(__dirname, 'static/worklist.html'), 'utf8'), 'worklist'));
  // Placeholder scorecard page with no network access; run-dashboard-build.mjs replaces it with live data (#4976).
  await generateScorecardPage({ outDir: OUT_DIR, env: {} });
  await cp(path.join(__dirname, 'static/pmo-dashboard.css'), path.join(OUT_DIR, 'assets/pmo-dashboard.css'));
  await cp(path.join(__dirname, 'static/pmo-dashboard.js'), path.join(OUT_DIR, 'assets/pmo-dashboard.js'));
  await cp(path.join(__dirname, 'static/pmo-queues.js'), path.join(OUT_DIR, 'assets/pmo-queues.js'));
  await cp(path.join(__dirname, 'static/pmo-worklist.js'), path.join(OUT_DIR, 'assets/pmo-worklist.js'));
  console.log(`Generated PMO dashboard with ${currentBook.parentStandaloneCount} current-book parent/standalone rows, ${nestedCount} nested child rows, and team-queue counts at ${OUT_DIR}`);
}

async function writeApiStats() {
  console.log(`GitHub API calls this build: ${apiStats.calls} (open pages ${apiStats.pages.open}, closed pages ${apiStats.pages.closed}, closed mode ${apiStats.closedMode}, retries ${apiStats.retries}, rate-limit remaining ${apiStats.rateLimitRemaining ?? 'n/a'})`);
  if (!STATS_PATH) return;
  await mkdir(path.dirname(STATS_PATH), { recursive: true });
  await writeFile(STATS_PATH, `${JSON.stringify(apiStats)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main()
    .then(writeApiStats)
    .catch(async (error) => {
      console.error(error);
      await writeApiStats().catch(() => {});
      process.exit(1);
    });
}
