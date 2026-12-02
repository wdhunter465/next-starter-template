#!/usr/bin/env node
// Weekly operations scorecard (#4599). Read-only. One markdown report for the
// last 7 days, from GitHub Actions runs, pull requests, and Issues. No
// Production writes and no new credentials.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { appendOpsStepSummary } from '../ci/ops_runtime_escalation.mjs';
import { JOBS, fetchJobStatus, runCheck } from './scheduled-job-health.mjs';
import { dayFilePath, latestRecords, newYorkDate } from './social-evidence.mjs';

export const SCORECARD_TITLE = 'Weekly scorecard';
export const UPTIME_WORKFLOW = 'ops-site-uptime-probe.yml';
export const BACKUP_WORKFLOW = 'ops-d1-backup-scheduled-daily-3268.yml';
const MONITOR_LABELS = new Set(['ops-exception', 'ops-runtime-failure']);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export function weekWindow(now = new Date()) {
  const end = new Date(now);
  const start = new Date(end.getTime() - WEEK_MS);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function ragUptime(percent) {
  if (percent == null) return 'red';
  if (percent >= 99.5) return 'green';
  if (percent >= 98) return 'amber';
  return 'red';
}

export function ragFailedJobs(count) {
  if (count <= 0) return 'green';
  if (count === 1) return 'amber';
  return 'red';
}

export function ragFirstPass(percent) {
  if (percent == null) return 'green';
  if (percent >= 90) return 'green';
  if (percent >= 75) return 'amber';
  return 'red';
}

export function ragHours(hours, greenUnder, amberUntil) {
  if (hours == null) return 'green';
  if (hours < greenUnder) return 'green';
  if (hours <= amberUntil) return 'amber';
  return 'red';
}

export function ragQueue(openCount, oldestHours) {
  if (openCount <= 0) return 'green';
  if (openCount <= 3 && oldestHours <= 24) return 'amber';
  return 'red';
}

export function ragBackupAge(hours) {
  if (hours == null) return 'red';
  if (hours < 30) return 'green';
  if (hours <= 48) return 'amber';
  return 'red';
}

export function uptimeFromRuns(runs) {
  const finished = (runs || []).filter((run) => run.conclusion === 'success' || run.conclusion === 'failure');
  if (finished.length === 0) return { samples: 0, percent: null };
  const successes = finished.filter((run) => run.conclusion === 'success').length;
  return { samples: finished.length, percent: (successes / finished.length) * 100 };
}

/**
 * Check names that run against main tip / schedules / issue wakes and must not
 * count against merged-PR CI first-pass (#5389).
 */
export const NON_PR_FIRST_PASS_CHECK_NAMES = new Set([
  'Dispatch Cursor wake',
  'Dispatch security unit tests',
  'Observe lgfc-cursor runner',
  'Deploy PMO dashboard to GitHub Pages',
  'discover',
  'post',
  'dispatch',
]);

export function firstPassRate(pulls) {
  const merged = pulls || [];
  if (merged.length === 0) return { merged: 0, percent: null };
  const passed = merged.filter((pull) => pull.firstPass).length;
  return { merged: merged.length, percent: (passed / merged.length) * 100 };
}

export function mainTipOpsFailureRate(pulls) {
  const merged = pulls || [];
  if (merged.length === 0) return { merged: 0, percent: null, hit: 0 };
  const hit = merged.filter((pull) => pull.mainTipOpsFailure).length;
  return { merged: merged.length, hit, percent: (hit / merged.length) * 100 };
}

export function isPrGateCheckName(name) {
  return Boolean(name) && !NON_PR_FIRST_PASS_CHECK_NAMES.has(name);
}

export function firstPassFromCheckRuns(runs) {
  const relevant = (runs || []).filter((run) => isPrGateCheckName(run.name));
  if (relevant.length === 0) return true;
  return relevant.every((run) => run.conclusion !== 'failure' && run.conclusion !== 'timed_out');
}

export function mainTipOpsFailureFromCheckRuns(runs) {
  return (runs || []).some(
    (run) => NON_PR_FIRST_PASS_CHECK_NAMES.has(run.name)
      && (run.conclusion === 'failure' || run.conclusion === 'timed_out'),
  );
}

function hoursBetween(start, end) {
  return (new Date(end).getTime() - new Date(start).getTime()) / HOUR_MS;
}

export function restoreHours(closed, stillOpen, now) {
  const durations = [
    ...(closed || []).map((issue) => hoursBetween(issue.createdAt, issue.closedAt)),
    ...(stillOpen || []).map((issue) => hoursBetween(issue.createdAt, now)),
  ];
  if (durations.length === 0) return { count: 0, open: (stillOpen || []).length, worstHours: null };
  return { count: (closed || []).length, open: (stillOpen || []).length, worstHours: Math.max(...durations) };
}

export function openedSplit(issues) {
  const list = issues || [];
  const monitored = list.filter((issue) => issue.monitored).length;
  return { total: list.length, monitored, person: list.length - monitored };
}

export function queueSnapshot(openIssues, now) {
  const list = openIssues || [];
  if (list.length === 0) return { open: 0, oldestHours: 0 };
  const oldestHours = Math.max(...list.map((issue) => hoursBetween(issue.createdAt, now)));
  return { open: list.length, oldestHours };
}

// Social posting counts by platform (#5198). Read-only, from what GITHUB_TOKEN can see: the reviewed
// queue (what was planned), the append-only audit branch (what happened, #5197) and the hand-off
// Issues the posting job opens for the Zapier platforms.
export const SOCIAL_PLATFORMS = ['x', 'facebook', 'instagram', 'pinterest'];
export const SOCIAL_PLATFORM_NAMES = { x: 'X', facebook: 'Facebook Page', instagram: 'Instagram', pinterest: 'Pinterest' };
export const SOCIAL_QUEUE_PATH = 'data/social-post-queue.json';
export const SOCIAL_REEL_QUEUE_PATH = 'data/social-reel-queue.json';
export const SOCIAL_AUDIT_BRANCH = 'social-audit';
export const SOCIAL_HANDOFF_LABEL = 'social-post';

/** The New York dates a window touches, oldest first. Steps of 12 hours so a short or long day is never skipped. */
export function windowDates(window) {
  const last = newYorkDate(window.end);
  const dates = [];
  for (let ms = Date.parse(window.start); dates.length < 60; ms += 12 * HOUR_MS) {
    const date = newYorkDate(new Date(ms).toISOString());
    if (date > last) break;
    if (!dates.includes(date)) dates.push(date);
  }
  if (!dates.includes(last)) dates.push(last);
  return dates;
}

/**
 * Counts each platform's posts for the window. Every planned post is in exactly one state: the
 * latest evidence record decides (confirmed, failed, missing, handed_off); with no record, a hand-off
 * Issue means handed_off; otherwise it is pending while inside the lateness window and not_logged after.
 * A hand-off is never counted as a success. A post left off Instagram by the queue is not_eligible.
 */
export function socialWeek({ queue, days = [], handoffs = [] }, window, now = new Date()) {
  const lateMs = (Number(queue?.lateness_hours) > 0 ? Number(queue.lateness_hours) : 4) * HOUR_MS;
  const posts = (queue?.posts || []).filter((p) => p.status === 'approved' && p.publish_at >= window.start && Date.parse(p.publish_at) <= Date.parse(window.end));
  const reels = (queue?.reels || []).filter((r) => r.status === 'approved' && r.publish_at >= window.start && Date.parse(r.publish_at) <= Date.parse(window.end));
  const latest = new Map();
  for (const day of days) {
    for (const record of latestRecords(day)) {
      const key = `${record.post_id}|${record.platform}`;
      const seen = latest.get(key);
      if (!seen || record.version > seen.version) latest.set(key, record);
    }
  }
  const handed = new Set(handoffs.map((h) => `${h.post_id}|${h.platform}`));
  const reelWentOut = (reel, platform) => latest.has(`${reel.id}|${platform}`) || handed.has(`${reel.id}|${platform}`);
  const postWentOut = (post, platform) => latest.has(`${post.id}|${platform}`) || handed.has(`${post.id}|${platform}`);
  const plannedItemsFor = (platform) => {
    const items = [];
    const activeReplacedDates = new Set();
    for (const reel of reels) {
      if (!reel.platforms?.includes(platform)) continue;
      const date = String(reel.id).slice(0, 10);
      const fallbackWentOut = posts.some((post) => newYorkDate(post.publish_at) === date && post.platforms.includes(platform) && postWentOut(post, platform));
      const countsAsVideo = reel.photo_post !== 'replace' || reelWentOut(reel, platform) || !fallbackWentOut;
      if (!countsAsVideo) continue;
      items.push({ id: reel.id, platform, publish_at: reel.publish_at, kind: 'video' });
      if (reel.photo_post === 'replace') activeReplacedDates.add(date);
    }
    for (const post of posts) {
      const date = newYorkDate(post.publish_at);
      if (activeReplacedDates.has(date)) continue;
      if (!post.platforms.includes(platform)) {
        if (platform === 'instagram') items.push({ id: post.id, platform, publish_at: post.publish_at, notEligible: true });
        continue;
      }
      items.push({ id: post.id, platform, publish_at: post.publish_at, kind: 'photo' });
    }
    return items;
  };
  const result = {};
  for (const platform of SOCIAL_PLATFORMS) {
    const c = { planned: 0, video: 0, confirmed: 0, failed: 0, missing: 0, handed_off: 0, not_logged: 0, pending: 0, not_eligible: 0 };
    for (const item of plannedItemsFor(platform)) {
      if (item.notEligible) {
        c.not_eligible += 1;
        continue;
      }
      const key = `${item.id}|${platform}`;
      const record = latest.get(key);
      if (record?.status === 'not_eligible') {
        c.not_eligible += 1;
        continue;
      }
      c.planned += 1;
      if (item.kind === 'video') c.video += 1;
      if (record?.status === 'confirmed') c.confirmed += 1;
      else if (record?.status === 'failed') c.failed += 1;
      else if (record?.status === 'missing') c.missing += 1;
      else if (record?.status === 'handed_off' || handed.has(key)) c.handed_off += 1;
      else if (now.getTime() - Date.parse(item.publish_at) < lateMs) c.pending += 1;
      else c.not_logged += 1;
    }
    const due = c.planned - c.pending;
    result[platform] = { ...c, successRate: due > 0 ? (c.confirmed / due) * 100 : null };
  }
  return result;
}

export function ragSocial(c) {
  if (c.planned === 0) return '—';
  if (c.failed + c.missing + c.not_logged > 0) return 'red';
  if (c.handed_off > 0) return 'amber';
  return 'green';
}

export function socialValue(c) {
  if (c.planned === 0) return c.not_eligible > 0 ? `no posts planned (${c.not_eligible} left off: photo shape)` : 'no posts planned';
  const parts = [`${c.confirmed} of ${c.planned} confirmed`];
  if (c.video) parts.push(`${c.video} video${c.video === 1 ? '' : 's'}`);
  if (c.failed) parts.push(`${c.failed} failed`);
  if (c.missing) parts.push(`${c.missing} missing`);
  if (c.handed_off) parts.push(`${c.handed_off} handed off, not verified`);
  if (c.not_logged) parts.push(`${c.not_logged} not logged`);
  if (c.pending) parts.push(`${c.pending} not yet due`);
  if (c.not_eligible) parts.push(`${c.not_eligible} left off (photo shape)`);
  return parts.join(', ');
}

export function socialRows(social, window, now = new Date()) {
  if (!social) return [];
  if (social.error) return [{ name: 'Social posts', value: `unavailable (${social.error})`, rag: '—' }];
  const week = socialWeek(social, window, now);
  return SOCIAL_PLATFORMS.map((platform) => ({
    name: `Social posts: ${SOCIAL_PLATFORM_NAMES[platform]}`,
    value: socialValue(week[platform]),
    rag: ragSocial(week[platform]),
  }));
}

// Weekly history (#5219). One row per week per platform, appended to an append-only file on the
// `scorecard-history` data branch and kept at least 10 years. A week already recorded is never
// rewritten, so a rerun adds nothing.
export const SOCIAL_HISTORY_FILE = 'social-weekly.jsonl';
export const SOCIAL_HISTORY_BRANCH = 'scorecard-history';

export function historyRows(week, window, recordedAt = new Date().toISOString()) {
  return SOCIAL_PLATFORMS.map((platform) => {
    const c = week[platform];
    return {
      week_start: window.start.slice(0, 10),
      week_end: window.end.slice(0, 10),
      platform,
      planned: c.planned,
      video: c.video ?? 0,
      confirmed: c.confirmed,
      failed: c.failed,
      missing: c.missing,
      handed_off: c.handed_off,
      not_logged: c.not_logged,
      pending: c.pending,
      not_eligible: c.not_eligible,
      success_rate: c.successRate == null ? null : Math.round(c.successRate * 10) / 10,
      recorded_at: recordedAt,
    };
  });
}

/** Parses a history file; a line that is not valid JSON is skipped. */
export function parseHistory(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

/** The lines to append: only rows whose week and platform are not already in the file. */
export function newHistoryLines(existingText, rows) {
  const seen = new Set(parseHistory(existingText).map((r) => `${r.week_start}|${r.platform}`));
  return rows.filter((r) => !seen.has(`${r.week_start}|${r.platform}`)).map((r) => `${JSON.stringify(r)}\n`);
}

/** Appends this week's rows to <dir>/social-weekly.jsonl; returns how many rows were added. */
export function recordHistory(dir, week, window, recordedAt) {
  const file = path.join(dir, SOCIAL_HISTORY_FILE);
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const lines = newHistoryLines(existing, historyRows(week, window, recordedAt));
  if (lines.length === 0) return 0;
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, existing + (existing && !existing.endsWith('\n') ? '\n' : '') + lines.join(''));
  return lines.length;
}

export function buildScorecard(facts, now = new Date()) {
  const window = facts.window || weekWindow(now);
  const uptime = uptimeFromRuns(facts.uptimeRuns);
  const failedJobs = facts.failedJobCount ?? 0;
  const firstPass = firstPassRate(facts.mergedPulls);
  const mainTipOps = mainTipOpsFailureRate(facts.mergedPulls);
  const restore = restoreHours(facts.closedOutages, facts.openOutages, now);
  const opened = openedSplit(facts.openedOpsIssues);
  const queue = queueSnapshot(facts.openOpsIssues, now);
  const backupAgeHours = facts.backupAgeHours ?? null;
  const blockers = facts.priorityOneProjects || [];
  return {
    window,
    rows: [
      {
        name: 'Website uptime (www and apex)',
        value: uptime.percent == null ? 'no samples' : `${uptime.percent.toFixed(1)}% of ${uptime.samples} probe runs`,
        rag: ragUptime(uptime.percent),
      },
      {
        name: 'Failed scheduled jobs now',
        value: String(failedJobs),
        rag: ragFailedJobs(failedJobs),
      },
      {
        name: 'PRs merged, and CI first-pass rate',
        value: firstPass.merged === 0 ? 'no merges' : `${firstPass.merged} merged, ${firstPass.percent.toFixed(1)}% first-pass`,
        rag: ragFirstPass(firstPass.percent),
      },
      {
        name: 'Main-tip operational check noise (non-PR)',
        value: mainTipOps.merged === 0
          ? 'no merges'
          : `${mainTipOps.hit} of ${mainTipOps.merged} merge tips had wake/schedule/Pages failures`,
        rag: mainTipOps.hit === 0 ? 'green' : mainTipOps.percent <= 25 ? 'amber' : 'red',
      },
      {
        name: 'Time to restore after an outage',
        value: restore.worstHours == null ? 'none' : `${restore.worstHours.toFixed(1)} h worst (${restore.count} closed, ${restore.open} still open)`,
        rag: ragHours(restore.worstHours, 24, 72),
      },
      {
        name: 'Ops issues opened',
        value: `${opened.total} (monitoring ${opened.monitored}, person ${opened.person})`,
        rag: '—',
      },
      {
        name: 'Operations queue',
        value: queue.open === 0 ? '0 open' : `${queue.open} open, oldest ${queue.oldestHours.toFixed(1)} h`,
        rag: ragQueue(queue.open, queue.oldestHours),
      },
      {
        name: 'Latest D1 backup age',
        value: backupAgeHours == null ? 'no successful backup' : `${backupAgeHours.toFixed(1)} h`,
        rag: ragBackupAge(backupAgeHours),
      },
      {
        name: 'Open Priority 1 project blockers',
        value: blockers.length === 0 ? 'none' : blockers.map((item) => `#${item.number} ${item.title}`).join('; '),
        rag: '—',
      },
      ...socialRows(facts.social, window, now),
    ],
  };
}

export function weekMarker(window) {
  return `<!-- weekly-scorecard:${window.start.slice(0, 10)}/${window.end.slice(0, 10)} -->`;
}

export function renderScorecard(card) {
  const lines = [
    weekMarker(card.window),
    '## Weekly operations scorecard',
    '',
    `- Week: ${card.window.start} to ${card.window.end}`,
    '- Sources: uptime probe runs (one run checks www and apex together), scheduled-job health, merged pull requests and their PR-gate check runs (first-pass excludes wake/schedule/Pages tip noise; that noise is a separate row), ops issue open and close times, the open Operations queue, the daily D1 backup workflow, open `pmo:priority:1` projects, the reviewed social post queue, the `social-audit` posting log and the social hand-off Issues.',
    '',
    '| Row | Value | RAG |',
    '| --- | --- | --- |',
  ];
  for (const row of card.rows) lines.push(`| ${row.name} | ${row.value} | ${row.rag} |`);
  return `${lines.join('\n')}\n`;
}

function nextPage(response) {
  const link = typeof response.headers?.get === 'function' ? response.headers.get('link') || '' : '';
  const match = link.match(/<([^>]+)>;\s*rel="next"/);
  return match ? match[1] : null;
}

async function getJson(fetchImpl, url, headers) {
  const response = await fetchImpl(url, { headers });
  if (!response.ok) throw new Error(`GET ${url} failed: ${response.status}`);
  const body = await response.json();
  return { body, next: nextPage(response) };
}

async function listRuns(context, file, window) {
  const runs = [];
  let url = `https://api.github.com/repos/${context.repository}/actions/workflows/${file}/runs?created=${encodeURIComponent(`${window.start}..${window.end}`)}&per_page=100`;
  while (url) {
    const page = await getJson(context.fetchImpl, url, context.headers);
    runs.push(...(page.body.workflow_runs || []));
    url = page.next;
  }
  return runs;
}

async function searchIssues(context, query) {
  const issues = [];
  let url = `https://api.github.com/search/issues?q=${encodeURIComponent(query)}&per_page=100`;
  while (url) {
    const page = await getJson(context.fetchImpl, url, context.headers);
    issues.push(...(page.body.items || []).filter((item) => !item.pull_request));
    url = page.next;
  }
  return issues;
}

function labelNames(issue) {
  return (issue.labels || []).map((label) => (typeof label === 'string' ? label : label.name));
}

function isMonitored(issue) {
  return labelNames(issue).some((name) => MONITOR_LABELS.has(name));
}

async function listAllCheckRuns(context, sha) {
  const runs = [];
  let url = `https://api.github.com/repos/${context.repository}/commits/${sha}/check-runs?per_page=100`;
  for (let page = 0; url && page < 20; page += 1) {
    const checks = await getJson(context.fetchImpl, url, context.headers);
    runs.push(...(checks.body.check_runs || []));
    url = checks.next;
  }
  return runs;
}

async function mergedPulls(context, window) {
  const pulls = [];
  let url = `https://api.github.com/repos/${context.repository}/pulls?state=closed&sort=updated&direction=desc&per_page=100`;
  for (let page = 0; url && page < 5; page += 1) {
    const result = await getJson(context.fetchImpl, url, context.headers);
    const batch = result.body || [];
    let olderThanWindow = false;
    for (const pull of batch) {
      if (pull.updated_at && pull.updated_at < window.start) olderThanWindow = true;
      if (pull.merged_at && pull.merged_at >= window.start && pull.merged_at <= window.end) pulls.push(pull);
    }
    if (olderThanWindow) break;
    url = result.next;
  }
  const withChecks = [];
  for (const pull of pulls) {
    // Prefer the PR head SHA so first-pass reflects pre-merge PR gates (#5389).
    // Still load merge-commit tip runs for the separate main-tip ops noise row.
    const headSha = pull.head?.sha;
    const mergeSha = pull.merge_commit_sha;
    const prSha = headSha || mergeSha;
    const prRuns = prSha ? await listAllCheckRuns(context, prSha) : [];
    const tipRuns = mergeSha && mergeSha !== prSha ? await listAllCheckRuns(context, mergeSha) : prRuns;
    withChecks.push({
      number: pull.number,
      firstPass: firstPassFromCheckRuns(prRuns),
      mainTipOpsFailure: mainTipOpsFailureFromCheckRuns(tipRuns),
    });
  }
  return withChecks;
}

async function readText(context, filePath, ref) {
  const url = `https://api.github.com/repos/${context.repository}/contents/${filePath}?ref=${encodeURIComponent(ref)}`;
  const response = await context.fetchImpl(url, { headers: { ...context.headers, Accept: 'application/vnd.github.raw+json' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GET ${filePath} failed: ${response.status}`);
  return typeof response.text === 'function' ? response.text() : JSON.stringify(await response.json());
}

export async function collectSocialFacts(context, window) {
  const queueText = await readText(context, SOCIAL_QUEUE_PATH, context.branch || 'main');
  if (!queueText) throw new Error('the social post queue was not found');
  const queue = JSON.parse(queueText);
  const reelQueueText = await readText(context, SOCIAL_REEL_QUEUE_PATH, context.branch || 'main');
  const reelQueue = reelQueueText ? JSON.parse(reelQueueText) : { reels: [] };
  const days = [];
  for (const date of windowDates(window)) {
    const text = await readText(context, dayFilePath(date), SOCIAL_AUDIT_BRANCH);
    if (text) days.push(JSON.parse(text));
  }
  const issues = await searchIssues(context, `repo:${context.repository} is:issue label:${SOCIAL_HANDOFF_LABEL} created:${window.start}..${window.end}`);
  const handoffs = issues
    .map((issue) => {
      const label = labelNames(issue).find((name) => name.startsWith('social:'))?.slice('social:'.length);
      const platform = label?.endsWith('-reel') ? label.slice(0, -'-reel'.length) : label;
      const post_id = String(issue.title || '').match(/\/api\/social\/(?:image|video)\/([^/?#\s]+)/)?.[1];
      return { platform, post_id };
    })
    .filter((h) => h.platform && h.post_id);
  return { queue: { lateness_hours: queue.lateness_hours, posts: queue.posts || [], reels: reelQueue.reels || [] }, days, handoffs };
}

export async function collectFacts(context, now = new Date(), { jobCheck } = {}) {
  const window = weekWindow(now);
  const repo = context.repository;
  const [uptimeRuns, backup, health, pulls, opened, queue, closedRuntime, closedException, openRuntime, openException, projects] = await Promise.all([
    listRuns(context, UPTIME_WORKFLOW, window),
    fetchJobStatus({ file: BACKUP_WORKFLOW }, context),
    (jobCheck || ((ctx) => runCheck(JOBS, ctx, now)))(context),
    mergedPulls(context, window),
    searchIssues(context, `repo:${repo} is:issue label:team:operations created:${window.start}..${window.end}`),
    searchIssues(context, `repo:${repo} is:issue is:open label:team:operations`),
    searchIssues(context, `repo:${repo} is:issue is:closed label:ops-runtime-failure closed:${window.start}..${window.end}`),
    searchIssues(context, `repo:${repo} is:issue is:closed label:ops-exception closed:${window.start}..${window.end}`),
    searchIssues(context, `repo:${repo} is:issue is:open label:ops-runtime-failure`),
    searchIssues(context, `repo:${repo} is:issue is:open label:ops-exception`),
    searchIssues(context, `repo:${repo} is:issue is:open label:pmo:priority:1 label:pmo:parent`),
  ]);
  const backupAgeHours = backup.lastSuccessAt ? (now.getTime() - new Date(backup.lastSuccessAt).getTime()) / HOUR_MS : null;
  const seen = new Set();
  const closedOutages = [];
  for (const issue of [...closedRuntime, ...closedException]) {
    if (seen.has(issue.number) || !issue.closed_at) continue;
    seen.add(issue.number);
    closedOutages.push({ createdAt: issue.created_at, closedAt: issue.closed_at });
  }
  const openSeen = new Set();
  const openOutages = [];
  for (const issue of [...openRuntime, ...openException]) {
    if (openSeen.has(issue.number)) continue;
    openSeen.add(issue.number);
    openOutages.push({ createdAt: issue.created_at });
  }
  let social;
  try {
    social = await collectSocialFacts(context, window);
  } catch (error) {
    social = { error: String(error?.message ?? error).slice(0, 160) };
  }
  return {
    window,
    social,
    uptimeRuns,
    failedJobCount: (health.results || []).filter((result) => !result.ok).length,
    mergedPulls: pulls,
    closedOutages,
    openOutages,
    openedOpsIssues: opened.map((issue) => ({ monitored: isMonitored(issue) })),
    openOpsIssues: queue.map((issue) => ({ createdAt: issue.created_at })),
    backupAgeHours,
    priorityOneProjects: projects.map((issue) => ({ number: issue.number, title: issue.title })),
  };
}

export function githubContext() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY || 'wdhunter465/next-starter-template';
  if (!token) return null;
  return {
    repository,
    branch: process.env.DEFAULT_BRANCH || 'main',
    fetchImpl: fetch,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'lgfc-weekly-operations-scorecard',
    },
  };
}

async function publishScorecard(context, report, window) {
  const { repository, headers, fetchImpl } = context;
  const marker = weekMarker(window);
  const listed = await getJson(
    fetchImpl,
    `https://api.github.com/search/issues?q=${encodeURIComponent(`repo:${repository} is:issue in:title "${SCORECARD_TITLE}"`)}&per_page=20`,
    headers,
  );
  let issue = (listed.body.items || []).find((item) => item.title === SCORECARD_TITLE && !item.pull_request);
  if (!issue) {
    const created = await fetchImpl(`https://api.github.com/repos/${repository}/issues`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: SCORECARD_TITLE,
        body: 'Standing weekly operations scorecard (#4599). Each week updates one comment so the history stays on this Issue.',
      }),
    });
    if (!created.ok) throw new Error(`create scorecard issue failed: ${created.status}`);
    issue = await created.json();
  }
  const comments = await getJson(fetchImpl, `https://api.github.com/repos/${repository}/issues/${issue.number}/comments?per_page=100`, headers);
  const existing = (comments.body || []).find((comment) => typeof comment.body === 'string' && comment.body.includes(marker));
  if (existing) {
    const updated = await fetchImpl(`https://api.github.com/repos/${repository}/issues/comments/${existing.id}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: report }),
    });
    if (!updated.ok) throw new Error(`update scorecard comment failed: ${updated.status}`);
  } else {
    const posted = await fetchImpl(`https://api.github.com/repos/${repository}/issues/${issue.number}/comments`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: report }),
    });
    if (!posted.ok) throw new Error(`post scorecard comment failed: ${posted.status}`);
  }
  return issue.number;
}

async function main() {
  const context = githubContext();
  if (!context) throw new Error('GITHUB_TOKEN or GH_TOKEN is required.');
  const now = new Date();
  const facts = await collectFacts(context, now);
  const card = buildScorecard(facts, now);
  const report = renderScorecard(card);
  console.log(report);
  appendOpsStepSummary(report);
  const historyFlag = process.argv.indexOf('--history-dir');
  if (historyFlag !== -1 && process.argv[historyFlag + 1]) {
    if (facts.social && !facts.social.error) {
      const added = recordHistory(process.argv[historyFlag + 1], socialWeek(facts.social, card.window, now), card.window, now.toISOString());
      console.log(`Social history: ${added} row(s) added`);
    } else {
      console.log(`Social history: nothing recorded (${facts.social?.error ?? 'no social facts'})`);
    }
  }
  if (process.argv.includes('--publish')) {
    const number = await publishScorecard(context, report, card.window);
    console.log(`Scorecard recorded on #${number}`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(error);
    process.exit(2);
  });
}
