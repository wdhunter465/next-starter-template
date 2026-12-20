#!/usr/bin/env node

/**
 * Lightweight Model C post-merge verification (#3753)
 */

import fs from 'node:fs';
import { assessModelCPaths, isModelCRootException } from './model_c_path_gate.mjs';
import { auditDiataxisFiles } from './diataxis_folder_audit.mjs';
import { postMergeIssueDispositionSection, dispositionKeepsSourceOpen } from './post_merge_source_issue_closeout.mjs';

export function assessModelCPostMerge({
  changedFiles = [],
  renames = [],
  root = '.',
  issueClosed = null,
  prMerged = null,
  baseRef = null,
  prBody = '',
  skipDiataxis = false,
} = {}) {
  const errors = [];
  const pathResult = assessModelCPaths({ changedFiles, renames });
  if (!pathResult.ok) {
    errors.push(...pathResult.errors);
  }

  let diataxisFindings = [];
  if (!skipDiataxis) {
    const markdown = (changedFiles || []).filter((f) => /\.md$/i.test(f));
    diataxisFindings = auditDiataxisFiles(markdown, { root });
    for (const finding of diataxisFindings) {
      if (finding.code === 'OUTSIDE_DIATAXIS_FOLDER') {
        const p = finding.file || '';
        if (
          p.startsWith('docs/governance/')
          || p.startsWith('docs/templates/')
          || p.startsWith('docs/archive/')
          || isModelCRootException(p)
        ) {
          continue;
        }
      }
      errors.push({
        code: `diataxis_${finding.code}`.toLowerCase(),
        message: `${finding.file}: ${finding.message}`,
        path: finding.file,
      });
    }
  }

  if (prMerged === false) {
    errors.push({
      code: 'pr_not_merged',
      message: 'Expected PR merged state for Model C post-merge verification.',
    });
  }

  // GitHub closes a source Issue only when its PR merges into the default branch, so a PR
  // merged into a stacked parent branch legitimately leaves the Issue open (#4667).
  // An unknown base keeps the strict check.
  const mergedIntoMain = baseRef === null || baseRef === 'main';
  // A PR that declares POST-MERGE ISSUE DISPOSITION keep-open preserves the Issue on purpose.
  const keepsOpen = dispositionKeepsSourceOpen(postMergeIssueDispositionSection(prBody));
  if (prMerged === true && issueClosed === false && mergedIntoMain && !keepsOpen) {
    errors.push({
      code: 'source_issue_open',
      message: 'Source Issue remains open after Model C merge; closeout evidence incomplete.',
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    pathResult,
    diataxisFindingCount: diataxisFindings.length,
  };
}

export function renderModelCPostMergeReport(result) {
  const lines = [
    'Model C post-merge verification',
    `ok: ${result.ok}`,
    `path ok: ${result.pathResult?.ok}`,
    `diataxis findings considered: ${result.diataxisFindingCount}`,
  ];
  for (const err of result.errors || []) {
    lines.push(`- ${err.code}: ${err.message}`);
  }
  return lines.join('\n');
}

function readListFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  return fs.readFileSync(filePath, 'utf8').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function runCli(env = process.env) {
  const changedFiles = readListFile(env.CHANGED_FILES_FILE);
  const result = assessModelCPostMerge({
    changedFiles,
    root: env.MODEL_C_ROOT || '.',
    issueClosed: env.MODEL_C_ISSUE_CLOSED === 'true' ? true : env.MODEL_C_ISSUE_CLOSED === 'false' ? false : null,
    prMerged: env.MODEL_C_PR_MERGED === 'true' ? true : env.MODEL_C_PR_MERGED === 'false' ? false : null,
    baseRef: env.MODEL_C_BASE_REF ? env.MODEL_C_BASE_REF : null,
    prBody: env.MODEL_C_PR_BODY_FILE && fs.existsSync(env.MODEL_C_PR_BODY_FILE) ? fs.readFileSync(env.MODEL_C_PR_BODY_FILE, 'utf8') : '',
    skipDiataxis: env.MODEL_C_SKIP_DIATAXIS === 'true',
  });
  console.log(renderModelCPostMergeReport(result));
  if (env.MODEL_C_POST_MERGE_RESULT_JSON) {
    fs.writeFileSync(env.MODEL_C_POST_MERGE_RESULT_JSON, `${JSON.stringify(result, null, 2)}\n`);
  }
  return result.ok ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = runCli();
}
