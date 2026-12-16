#!/usr/bin/env node
/**
 * #6129 — open one Operations Issue when the daily D1 export has not succeeded
 * in 26 hours. A scheduled run that never starts currently raises no failure.
 *
 * Uses `gh run list` against `ops-d1-backup-scheduled-daily-3268.yml`. Dedupes
 * on an already-open Issue with the same title. Never prints secret values.
 * `--dry-run` reports the decision and does not create or comment on Issues.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const RESULT_JSON_PATH = 'd1-backup-missing-alert-6129-result.json';
export const RESULT_MD_PATH = 'd1-backup-missing-alert-6129-result.md';
export const DAILY_WORKFLOW = 'ops-d1-backup-scheduled-daily-3268.yml';
export const THRESHOLD_HOURS = 26;
export const ALERT_TITLE = 'OPS: D1 daily backup missing (no successful export in 26 hours)';
export const ALERT_MARKER = '<!-- d1-backup-missing-alert-6129 -->';

export function hoursSince(iso, now = new Date()) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return (now.getTime() - ms) / (60 * 60 * 1000);
}

export function latestSuccessfulRun(runs) {
  const successes = (runs || []).filter((run) => String(run?.conclusion || '').toLowerCase() === 'success');
  successes.sort((a, b) => Date.parse(b.updatedAt || b.createdAt || 0) - Date.parse(a.updatedAt || a.createdAt || 0));
  return successes[0] || null;
}

export function evaluateBackupFreshness(runs, now = new Date(), thresholdHours = THRESHOLD_HOURS) {
  const latest = latestSuccessfulRun(runs);
  if (!latest) {
    return { fresh: false, reason: 'no successful daily export run found', ageHours: null, latest };
  }
  const stamp = latest.updatedAt || latest.createdAt;
  const ageHours = hoursSince(stamp, now);
  if (ageHours == null) {
    return { fresh: false, reason: 'latest successful run has no usable timestamp', ageHours: null, latest };
  }
  if (ageHours > thresholdHours) {
    return {
      fresh: false,
      reason: `latest successful export is ${ageHours.toFixed(1)} hours old (threshold ${thresholdHours})`,
      ageHours,
      latest,
    };
  }
  return { fresh: true, reason: `latest successful export is ${ageHours.toFixed(1)} hours old`, ageHours, latest };
}

export function buildResultMarkdown(result) {
  return [
    ALERT_MARKER,
    '## #6129 missing D1 backup alert',
    '',
    `- Checked at: ${result.checkedAt}`,
    `- Workflow: \`${DAILY_WORKFLOW}\``,
    `- Threshold: ${THRESHOLD_HOURS} hours`,
    `- Fresh: ${result.fresh ? 'YES' : 'NO'}`,
    `- Reason: ${result.reason}`,
    `- Dry run: ${result.dryRun ? 'YES' : 'NO'}`,
    `- Existing open alert Issue: ${result.existingIssue ? `#${result.existingIssue}` : 'none'}`,
    `- Action: ${result.action}`,
    '- Secret values are not included.',
  ].join('\n');
}

function runGh(args) {
  return spawnSync('gh', args, { encoding: 'utf8', env: process.env });
}

function parseJson(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function main({ dryRun = process.argv.includes('--dry-run') } = {}) {
  const listed = runGh([
    'run',
    'list',
    `--workflow=${DAILY_WORKFLOW}`,
    '--limit',
    '30',
    '--json',
    'databaseId,conclusion,status,createdAt,updatedAt,url',
  ]);
  if (listed.status !== 0) {
    console.error('FAIL-CLOSED: gh run list failed.');
    process.exitCode = 1;
    return;
  }
  const runs = parseJson(listed.stdout, []);
  const freshness = evaluateBackupFreshness(runs);
  const result = {
    checkedAt: new Date().toISOString(),
    fresh: freshness.fresh,
    reason: freshness.reason,
    ageHours: freshness.ageHours,
    latestRunUrl: freshness.latest?.url || null,
    dryRun,
    existingIssue: null,
    action: freshness.fresh ? 'none' : 'open-or-comment',
  };

  if (!freshness.fresh) {
    const existing = runGh([
      'issue',
      'list',
      '--state',
      'open',
      '--search',
      `in:title ${ALERT_TITLE}`,
      '--json',
      'number,title',
    ]);
    const issues = existing.status === 0 ? parseJson(existing.stdout, []) : [];
    const match = issues.find((issue) => issue.title === ALERT_TITLE);
    result.existingIssue = match?.number || null;

    if (dryRun) {
      result.action = result.existingIssue ? `would-comment #${result.existingIssue}` : 'would-open';
    } else if (result.existingIssue) {
      const commented = runGh(['issue', 'comment', String(result.existingIssue), '--body', buildResultMarkdown(result)]);
      if (commented.status !== 0) {
        console.error('FAIL-CLOSED: could not comment on the existing alert Issue.');
        process.exitCode = 1;
      } else {
        result.action = `commented #${result.existingIssue}`;
      }
    } else {
      const body = [
        buildResultMarkdown(result),
        '',
        'The scheduled daily D1 export (`ops-d1-backup-scheduled-daily-3268.yml`) has no successful run inside 26 hours.',
        'This Issue is the missing-backup alert from #6129. No Production D1 write was attempted.',
      ].join('\n');
      const created = runGh([
        'issue',
        'create',
        '--title',
        ALERT_TITLE,
        '--body',
        body,
        '--label',
        'team:operations',
        '--label',
        'ops:priority:2',
        '--label',
        'intent:ops',
        '--label',
        'ops-exception',
      ]);
      if (created.status !== 0) {
        console.error('FAIL-CLOSED: could not open the missing-backup Operations Issue.');
        process.exitCode = 1;
      } else {
        result.action = `opened ${String(created.stdout || '').trim()}`;
      }
    }
  }

  fs.writeFileSync(RESULT_JSON_PATH, `${JSON.stringify(result, null, 2)}\n`);
  fs.writeFileSync(RESULT_MD_PATH, `${buildResultMarkdown(result)}\n`);
  if (!process.exitCode) {
    console.log(`OK: missing-backup check; fresh=${result.fresh}; action=${result.action}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main();
  if (process.exitCode) process.exit(process.exitCode);
}
