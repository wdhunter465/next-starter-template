#!/usr/bin/env node
/**
 * Writes a human-readable GitHub Actions step summary for a
 * gehrig-content-discovery.yml run: what was discovered and each source's
 * search-run outcome. Never records a rights conclusion -- that stays a
 * separate, human-only step per #3551.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CANDIDATES_FILE = 'data/research/lou-gehrig-content-candidates-external-discovery.json';
const SEARCH_RUNS_FILE = 'data/research/lou-gehrig-content-candidates-external-discovery.search-runs.json';
const LICENSE_NOTES_FILE = 'data/research/lou-gehrig-content-candidates-external-discovery.license-notes.json';

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    console.error(`Failed to parse ${filePath}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function escapeMarkdownTableCell(value) {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r\n|\r|\n/g, ' ');
}

function formatCandidatesTable(candidates) {
  if (!candidates || candidates.length === 0) {
    return '_No candidates discovered._\n';
  }
  const rows = candidates
    .map(
      (c) =>
        `| ${escapeMarkdownTableCell(c.candidate_id)} | ${escapeMarkdownTableCell(c.source_name)} | ${escapeMarkdownTableCell(c.title)} | ${escapeMarkdownTableCell(c.date_or_period || '')} | ${escapeMarkdownTableCell((c.people_tags || []).join(', '))} | ${escapeMarkdownTableCell(c.credit_line || '')} | ${escapeMarkdownTableCell(c.source_url || '(none)')} |`,
    )
    .join('\n');
  return `| Candidate ID | Source | Title | Date/Period | People Tags | Credit Line | Source URL |\n| --- | --- | --- | --- | --- | --- | --- |\n${rows}\n`;
}

function formatCaptionsTable(candidates) {
  const withCaption = (candidates || []).filter((c) => c.summary);
  if (withCaption.length === 0) {
    return '_No candidate captions/summaries for this run._\n';
  }
  const rows = withCaption
    .map((c) => `| ${escapeMarkdownTableCell(c.candidate_id)} | ${escapeMarkdownTableCell(c.summary)} |`)
    .join('\n');
  return `| Candidate ID | Caption / Summary |\n| --- | --- |\n${rows}\n`;
}

function formatSearchRunsTable(searchRuns) {
  if (!searchRuns || searchRuns.length === 0) {
    return '_No search-run records._\n';
  }
  const rows = searchRuns
    .map(
      (r) =>
        `| ${escapeMarkdownTableCell(r.run_uid)} | ${escapeMarkdownTableCell(r.source_domain)} | ${escapeMarkdownTableCell(r.status)} | ${escapeMarkdownTableCell(r.discovered_count)} | ${escapeMarkdownTableCell(r.error_summary || '')} |`,
    )
    .join('\n');
  return `| Run UID | Source | Status | Discovered | Error |\n| --- | --- | --- | --- | --- |\n${rows}\n`;
}

function formatLicenseNotesTable(licenseNotes) {
  if (!licenseNotes || licenseNotes.length === 0) {
    return '_No Wikimedia Commons license notes for this run._\n';
  }
  const rows = licenseNotes
    .map(
      (n) =>
        `| ${escapeMarkdownTableCell(n.candidate_id)} | ${escapeMarkdownTableCell(n.title)} | ${escapeMarkdownTableCell(n.license_short_name || '(none)')} | ${escapeMarkdownTableCell(n.license_url || '')} | ${escapeMarkdownTableCell(n.artist || '')} | ${escapeMarkdownTableCell(n.attribution || '')} |`,
    )
    .join('\n');
  return `| Candidate ID | Title | License | License URL | Artist | Attribution |\n| --- | --- | --- | --- | --- | --- |\n${rows}\n`;
}

const SOURCE_OUTAGE_STATUSES = new Set(['source_error', 'rate_limited']);

export function countConsecutiveFailures(conclusions) {
  let count = 0;
  for (const conclusion of conclusions) {
    if (conclusion === 'failure') count += 1;
    else break;
  }
  return count;
}

export function decideGuard({ haltAt, reenableAt, reenableRequested }) {
  if (reenableRequested) return 'run';
  if (haltAt && (!reenableAt || haltAt > reenableAt)) return 'halted';
  return 'run';
}

// pass: no source stayed down.
// fail: the job fails after import so the outage is visible. Import already ran.
// halt: this is the third consecutive failure. Open one Issue and do not fail.
// skip (#5239): an hourly run has one source, so one rate limit would otherwise fail the whole run and
// three in a row would halt the workflow. When every outage is a rate limit, the step comes round again
// one plan cycle later, so the run stays green. A real source_error still fails and counts toward the halt.
// covered (#5569): a fallback source brought in at least one new candidate, so the run did its job. The outage is
// recorded in the job summary and the source-health table, and the run stays green.
export function decideOutage({
  sourceErrorCount,
  consecutivePriorFailures,
  hourly = false,
  rateLimitedOnly = false,
  coveredByFallback = false,
}) {
  if (!sourceErrorCount) return 'pass';
  if (coveredByFallback) return 'covered';
  if (hourly && rateLimitedOnly) return 'skip';
  if (consecutivePriorFailures >= 2) return 'halt';
  return 'fail';
}

// True when at least one source stayed down and every one of them was only rate limited.
export function onlyRateLimited(searchRuns) {
  const outages = (searchRuns ?? []).filter((run) => SOURCE_OUTAGE_STATUSES.has(run.status));
  return outages.length > 0 && outages.every((run) => run.status === 'rate_limited');
}

function runFilters(run) {
  if (!run || run.filters === undefined || run.filters === null) return {};
  if (typeof run.filters === 'object') return run.filters;
  try {
    const parsed = JSON.parse(run.filters);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// #5569: true when a run drew from the approved fallback list and that fallback source brought in a new candidate.
export function coveredByFallback(searchRuns) {
  return (searchRuns ?? []).some((run) => runFilters(run).fallback_for && Number(run.new_count ?? run.discovered_count ?? 0) > 0);
}

export function countSourceOutages(searchRuns) {
  return (searchRuns ?? []).filter((run) => SOURCE_OUTAGE_STATUSES.has(run.status)).length;
}


// ---- Source health (#5569) -------------------------------------------------------------------------------------
// Repeat offender: 3 or more failures in a row, or a failure rate of 30% or more over at least 10 attempts.
export const OFFENDER_STREAK = 3;
export const OFFENDER_MIN_ATTEMPTS = 10;
export const OFFENDER_RATE = 0.3;

// attempts: newest first, one entry per search-run: { source, status }. Returns one row per source.
export function summarizeSourceHealth(attempts) {
  const bySource = new Map();
  for (const attempt of attempts ?? []) {
    if (!attempt?.source) continue;
    if (!bySource.has(attempt.source)) bySource.set(attempt.source, { source: attempt.source, attempts: 0, errors: 0, rateLimited: 0, streak: 0, streakOpen: true });
    const row = bySource.get(attempt.source);
    row.attempts += 1;
    const failed = SOURCE_OUTAGE_STATUSES.has(attempt.status);
    if (attempt.status === 'source_error') row.errors += 1;
    if (attempt.status === 'rate_limited') row.rateLimited += 1;
    if (failed && row.streakOpen) row.streak += 1;
    else row.streakOpen = false;
  }
  return [...bySource.values()]
    .map((entry) => {
      const row = { source: entry.source, attempts: entry.attempts, errors: entry.errors, rateLimited: entry.rateLimited, streak: entry.streak };
      const failures = row.errors + row.rateLimited;
      const failureRate = row.attempts > 0 ? failures / row.attempts : 0;
      const repeatOffender = row.streak >= OFFENDER_STREAK || (row.attempts >= OFFENDER_MIN_ATTEMPTS && failureRate >= OFFENDER_RATE);
      return { ...row, failures, failureRate, repeatOffender };
    })
    .sort((a, b) => b.failureRate - a.failureRate || a.source.localeCompare(b.source));
}

export function attemptsFromSearchRuns(searchRuns) {
  return (searchRuns ?? []).map((run) => ({ source: run.source_domain, status: run.status }));
}

export function formatSourceHealthTable(rows) {
  if (!rows || rows.length === 0) return '_No source history yet._\n';
  const lines = rows.map(
    (r) =>
      `| ${escapeMarkdownTableCell(r.source)} | ${r.attempts} | ${r.errors} | ${r.rateLimited} | ${Math.round(r.failureRate * 100)}% | ${r.streak} | ${r.repeatOffender ? '**REPEAT OFFENDER**' : 'ok'} |`,
  );
  return `| Source | Attempts | Errors | Rate limited | Failure rate | Current streak | Status |\n| --- | --- | --- | --- | --- | --- | --- |\n${lines.join('\n')}\n`;
}

export function offenderIssueTitle(source) {
  return `OPS: Gehrig discovery source ${source} keeps failing; remove it from the approved list?`;
}

function unzipFirstJson(buffer, wanted) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gehrig-health-'));
  const zipPath = path.join(dir, 'a.zip');
  try {
    fs.writeFileSync(zipPath, Buffer.from(buffer));
    return execFileSync('unzip', ['-p', zipPath, wanted], { encoding: 'utf8', maxBuffer: 5_000_000 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Reads the search-runs of the newest `limit` runs from their uploaded artifacts. Returns attempts, newest first.
export async function loadRecentAttempts({ repository, currentRunId, limit = 60, fetchJson = githubGet, fetchZip = githubGetBinary }) {
  const list = await fetchJson(`/repos/${repository}/actions/artifacts?name=gehrig-discovery-results&per_page=${limit}`);
  const artifacts = (list.artifacts ?? [])
    .filter((a) => !a.expired && String(a.workflow_run?.id) !== String(currentRunId))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const attempts = [];
  for (const artifact of artifacts) {
    try {
      const zip = await fetchZip(`/repos/${repository}/actions/artifacts/${artifact.id}/zip`);
      const text = unzipFirstJson(zip, '*.search-runs.json');
      attempts.push(...attemptsFromSearchRuns(JSON.parse(text).search_runs));
    } catch (error) {
      console.error(`artifact ${artifact.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return attempts;
}

function setOutput(name, value) {
  const line = `${name}=${value}`;
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
  console.log(line);
}

function githubHeaders() {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${process.env.GH_TOKEN || process.env.GITHUB_TOKEN}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function githubGet(pathname) {
  const response = await fetch(`https://api.github.com${pathname}`, { headers: githubHeaders() });
  if (!response.ok) {
    throw new Error(`${pathname} -> HTTP ${response.status}`);
  }
  return response.json();
}

async function githubGetBinary(pathname) {
  const response = await fetch(`https://api.github.com${pathname}`, { headers: githubHeaders() });
  if (!response.ok) throw new Error(`${pathname} -> HTTP ${response.status}`);
  return response.arrayBuffer();
}

function newestArtifactTime(artifacts, name) {
  const matches = (artifacts ?? []).filter((artifact) => artifact.name === name && !artifact.expired);
  if (matches.length === 0) return null;
  return matches.map((artifact) => artifact.created_at).sort().at(-1);
}

export async function evaluateGuard({ repository, currentRunId, reenableRequested, fetchImpl = githubGet }) {
  if (!repository || !(process.env.GH_TOKEN || process.env.GITHUB_TOKEN)) {
    return { mode: 'run', consecutiveFailures: 0 };
  }
  const artifacts = await fetchImpl(`/repos/${repository}/actions/artifacts?per_page=100`);
  const haltAt = newestArtifactTime(artifacts.artifacts, 'gehrig-discovery-halted');
  const reenableAt = newestArtifactTime(artifacts.artifacts, 'gehrig-discovery-reenabled');
  const mode = decideGuard({ haltAt, reenableAt, reenableRequested });
  if (mode === 'halted') return { mode, consecutiveFailures: 0 };
  const runs = await fetchImpl(
    `/repos/${repository}/actions/workflows/gehrig-content-discovery.yml/runs?per_page=20`,
  );
  const conclusions = (runs.workflow_runs ?? [])
    .filter((run) => String(run.id) !== String(currentRunId) && run.status === 'completed')
    .map((run) => run.conclusion);
  return { mode: 'run', consecutiveFailures: countConsecutiveFailures(conclusions) };
}

async function guardMain() {
  const reenableRequested = process.env.REENABLE === 'REENABLE_GEHRIG_DISCOVERY';
  try {
    const result = await evaluateGuard({
      repository: process.env.GITHUB_REPOSITORY,
      currentRunId: process.env.GITHUB_RUN_ID,
      reenableRequested,
    });
    setOutput('mode', result.mode);
    setOutput('consecutive_failures', String(result.consecutiveFailures));
    setOutput('reenable', reenableRequested ? 'true' : 'false');
    if (result.mode === 'halted') {
      console.log('Gehrig Content Discovery is halted after 3 consecutive failures. Re-enable with workflow_dispatch input reenable=REENABLE_GEHRIG_DISCOVERY.');
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    setOutput('mode', 'run');
    setOutput('consecutive_failures', '0');
    setOutput('reenable', 'false');
  }
}

async function openHaltIssue() {
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const response = await fetch(`https://api.github.com/repos/${repository}/issues`, {
    method: 'POST',
    headers: { ...githubHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'OPS EXCEPTION: Gehrig Content Discovery halted after 3 consecutive failures',
      labels: ['team:operations', 'ops-exception'],
      body: [
        'Gehrig Content Discovery failed 3 consecutive runs. This job is halted.',
        '',
        'Further scheduled runs pass without collecting or importing until a person re-enables it.',
        'Re-enable: Actions → Gehrig Content Discovery → Run workflow, and set reenable to REENABLE_GEHRIG_DISCOVERY.',
        '',
        `Run: ${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${repository}/actions/runs/${process.env.GITHUB_RUN_ID || ''}`,
        '',
        'There is no shared halt for every GitHub Action. This halt covers only Gehrig Content Discovery (#4588).',
      ].join('\n'),
    }),
  });
  if (!response.ok) {
    throw new Error(`issue create -> HTTP ${response.status} ${await response.text()}`);
  }
  return response.json();
}

async function outageMain() {
  const searchRunsData = readJsonIfExists(path.join(process.cwd(), SEARCH_RUNS_FILE));
  const sourceErrorCount = countSourceOutages(searchRunsData?.search_runs);
  const discoveryFailed = process.env.DISCOVERY_OUTCOME === 'failure';
  const effectiveErrors = sourceErrorCount > 0 ? sourceErrorCount : discoveryFailed ? 1 : 0;
  const consecutivePriorFailures = Number(process.env.CONSECUTIVE_PRIOR_FAILURES ?? 0);
  const hourly = process.env.DISCOVERY_HOURLY === 'true';
  // A discovery step that failed outright (not just a source outage in its search-runs) is never a skip.
  const rateLimitedOnly = !discoveryFailed && onlyRateLimited(searchRunsData?.search_runs);
  const action = decideOutage({
    sourceErrorCount: effectiveErrors,
    consecutivePriorFailures: Number.isFinite(consecutivePriorFailures) ? consecutivePriorFailures : 0,
    hourly,
    rateLimitedOnly,
    // Only an hourly run draws from the fallback list, and only when no outright step failure happened.
    coveredByFallback: hourly && !discoveryFailed && coveredByFallback(searchRunsData?.search_runs),
  });
  setOutput('action', action);
  if (action === 'pass') return;
  if (action === 'covered') {
    const message = `The planned source stayed down (${effectiveErrors} outage(s) recorded). An approved fallback source brought in new candidates, so the run stays green. See the source-health table.`;
    console.log(message);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `**Covered by fallback:** ${message}\n`);
    return;
  }
  if (action === 'skip') {
    const message = `Hourly discovery step was rate limited (${effectiveErrors} source(s)). Skipped; it comes round again next cycle. Run stays green.`;
    console.log(message);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `**Rate limited, skipped:** ${message}\n`);
    return;
  }
  if (action === 'fail') {
    console.error(
      `${effectiveErrors} discovery source(s) stayed down after retries. Other sources were imported. This failed step is the outage signal.`,
    );
    process.exitCode = 1;
    return;
  }
  try {
    const issue = await openHaltIssue();
    fs.mkdirSync('gehrig-discovery-halted', { recursive: true });
    fs.writeFileSync('gehrig-discovery-halted/halted-at.txt', `${new Date().toISOString()}\n`);
    setOutput('halt_check', 'true');
    console.log(`Opened ${issue.html_url}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

async function openOffenderIssue(source, row) {
  const repository = process.env.GITHUB_REPOSITORY;
  const title = offenderIssueTitle(source);
  const query = `repo:${repository} is:issue in:title "Gehrig discovery source ${source} keeps failing"`;
  const found = await githubGet(`/search/issues?q=${encodeURIComponent(query)}&per_page=10`);
  const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
  // An open Issue, or one closed in the last 30 days (a decision to keep the source), means do not ask again.
  if ((found.items ?? []).some((item) => item.state === 'open' || Date.parse(item.created_at) > cutoff)) return null;
  const response = await fetch(`https://api.github.com/repos/${repository}/issues`, {
    method: 'POST',
    headers: { ...githubHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title,
      labels: ['team:operations', 'ops:priority:4'],
      body: [
        `Gehrig Content Discovery marked **${source}** a repeat offender (#5569).`,
        '',
        `- Attempts in the last runs: ${row.attempts}; errors: ${row.errors}; rate limited: ${row.rateLimited}; failure rate: ${Math.round(row.failureRate * 100)}%; current streak: ${row.streak}`,
        `- Rule: ${OFFENDER_STREAK} failures in a row, or ${Math.round(OFFENDER_RATE * 100)}% or more over at least ${OFFENDER_MIN_ATTEMPTS} attempts.`,
        '',
        'Decision for Product Authority: keep this source in the approved fallback list and the query plan, or remove it.',
        '',
        `Run: ${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${repository}/actions/runs/${process.env.GITHUB_RUN_ID || ''}`,
        '',
        '---',
        '_Generated by [Claude Code](https://claude.ai/code)_',
      ].join('\n'),
    }),
  });
  if (!response.ok) throw new Error(`issue create -> HTTP ${response.status} ${await response.text()}`);
  return response.json();
}

// Never fails the run: source health is a report, not a gate.
async function healthMain() {
  try {
    const current = readJsonIfExists(path.join(process.cwd(), SEARCH_RUNS_FILE));
    const history = await loadRecentAttempts({ repository: process.env.GITHUB_REPOSITORY, currentRunId: process.env.GITHUB_RUN_ID });
    const rows = summarizeSourceHealth([...attemptsFromSearchRuns(current?.search_runs), ...history]);
    const markdown = `\n### Source health (this run and the previous runs on record)\n\n${formatSourceHealthTable(rows)}\nRepeat offender: ${OFFENDER_STREAK} failures in a row, or ${Math.round(OFFENDER_RATE * 100)}% or more over at least ${OFFENDER_MIN_ATTEMPTS} attempts.\n`;
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
    console.log(markdown);
    for (const row of rows.filter((r) => r.repeatOffender)) {
      const issue = await openOffenderIssue(row.source, row);
      if (issue) console.log(`Opened ${issue.html_url}`);
    }
  } catch (error) {
    console.error(`source health skipped: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function main() {
  const repoRoot = process.cwd();
  const candidatesData = readJsonIfExists(path.join(repoRoot, CANDIDATES_FILE));
  const searchRunsData = readJsonIfExists(path.join(repoRoot, SEARCH_RUNS_FILE));
  const licenseNotesData = readJsonIfExists(path.join(repoRoot, LICENSE_NOTES_FILE));

  const candidates = candidatesData?.candidates ?? [];
  const searchRuns = searchRunsData?.search_runs ?? [];
  const licenseNotes = licenseNotesData?.license_notes ?? [];

  const markdown = [
    '## Gehrig Content Discovery (#3551 / #3552)',
    '',
    `Discovered **${candidates.length}** candidate(s) across ${searchRuns.length} source run(s). Metadata only -- no rights conclusion recorded, nothing published.`,
    coveredByFallback(searchRuns)
      ? `**Fallback used:** the planned source stayed down or found nothing new, and an approved fallback source brought in candidates. The outage is recorded in the search runs below and in the source-health table. The run stays green.`
      : countSourceOutages(searchRuns) > 0
      ? `**Source outage:** ${countSourceOutages(searchRuns)} source(s) stayed down after retries. Their search-runs are source_error or rate_limited. Candidates from the other sources are kept and imported. This job fails after import so the outage stays visible.`
      : '',
    '',
    '### Search runs',
    formatSearchRunsTable(searchRuns),
    '### Candidates',
    formatCandidatesTable(candidates),
    '### Captions',
    '_Uploader/source-provided caption text (e.g. Wikimedia\'s ImageDescription), not independently verified -- a description, not a rights statement._',
    '',
    formatCaptionsTable(candidates),
    '### Wikimedia Commons license notes',
    '_Uploader-asserted at time of discovery -- not a verified fact. Mislabeled licenses are a known, recurring problem on Commons. Confirm on the file page itself before recording any rights_evidence conclusion._',
    '',
    formatLicenseNotesTable(licenseNotes),
    '### Next step',
    'Review the candidates above. To record rights evidence and ingest one, use:',
    '- `POST /api/admin/content-pipeline/rights-evidence` (requires reviewer + conclusion_rationale)',
    '- `POST /api/admin/content-pipeline/ingest` (requires a recorded conclusion first)',
    '',
    'Neither step is automated -- both require a human rights determination per #3551.',
    '',
  ].join('\n');

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  }
  console.log(markdown);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const mode = process.argv[2];
  const pending =
    mode === '--guard' ? guardMain() : mode === '--outage' ? outageMain() : mode === '--health' ? healthMain() : Promise.resolve(main());
  pending.catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
