#!/usr/bin/env node
/**
 * Fixed LGFC Cursor dispatch wrapper.
 *
 * Accepts identifiers only. Never interpolates Issue/comment bodies into
 * shell or Cursor argv. Cursor must fetch the live source Issue after start.
 *
 * Usage:
 *   node scripts/lgfc-cursor-dispatch/dispatch.mjs \
 *     --repo wdhunter465/next-starter-template \
 *     --issue 3212 \
 *     --event workflow_dispatch \
 *     --delivery-id wake-123-3212 \
 *     --run-id 123 \
 *     [--dry-run] [--workspace /path]
 */

import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseDispatchArgv, buildIdentifiersOnlyPrompt } from './lib/argv.mjs';
import {
  acquireDispatchLock,
  resolveAndValidateWorkspace,
  resolveAgentBinary,
  probeCursorCliAuth,
  postCliAuthRequiredComment,
} from './lib/preflight.mjs';
import {
  cloudLaunchDecision,
  nextEventAction,
  parseIssueRuntime,
} from './lib/event-routing.mjs';

function log(level, message, extra = {}) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    component: 'lgfc-cursor-dispatch',
    message,
    ...extra,
  });
  if (level === 'error') console.error(line);
  else console.log(line);
}

function defaultLockPath() {
  return (
    process.env.LGFC_CURSOR_DISPATCH_LOCK ||
    path.join(os.homedir(), '.lgfc-cursor-dispatch', 'dispatch.lock')
  );
}

function readIssueRuntime(repo, issueNumber) {
  if (process.env.LGFC_CURSOR_DISPATCH_RUNTIME) {
    return parseIssueRuntime(`Runtime: ${process.env.LGFC_CURSOR_DISPATCH_RUNTIME}`);
  }
  const result = spawnSync(
    'gh',
    ['issue', 'view', String(issueNumber), '--repo', repo, '--json', 'body', '--jq', '.body'],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) return 'local';
  return parseIssueRuntime(result.stdout);
}

function invokeLocalAgent({ binary, prompt, workspace }) {
  const commonArgs = [
    '-p',
    prompt,
    '--output-format',
    'text',
    '--workspace',
    workspace,
    '--trust',
  ];
  const args = binary.kind === 'cursor-agent' ? ['agent', ...commonArgs] : commonArgs;
  log('info', 'cursor_invoke', {
    bin: binary.bin,
    kind: binary.kind,
    args: args.filter((a) => a !== prompt),
    promptLength: prompt.length,
  });
  const result = spawnSync(binary.bin, args, {
    cwd: workspace,
    env: process.env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout = String(result.stdout || '').slice(0, 4000);
  const stderr = String(result.stderr || '').slice(0, 2000);
  if (result.error) {
    log('error', 'cursor_exec_error', { detail: String(result.error) });
    return { ok: false, exitCode: 7 };
  }
  log('info', 'cursor_exit', {
    status: result.status,
    stdoutPreview: stdout.slice(0, 500),
    stderrPreview: stderr.slice(0, 500),
  });
  return { ok: result.status === 0, exitCode: result.status === 0 ? 0 : 8 };
}

function main(argv = process.argv.slice(2)) {
  const parsed = parseDispatchArgv(argv);
  if (!parsed.ok) {
    log('error', 'argv_rejected', { error: parsed.error });
    process.exitCode = 2;
    return;
  }

  const { values } = parsed;
  log('info', 'dispatch_start', {
    repo: values.repo,
    issue: values.issueNumber,
    event: values.event,
    deliveryId: values.deliveryId,
    runId: values.runId,
    dryRun: values.dryRun,
  });

  const workspaceResult = resolveAndValidateWorkspace(values.workspace);
  if (!workspaceResult.ok) {
    log('error', 'preflight_failed', { error: workspaceResult.error });
    process.exitCode = 3;
    return;
  }

  const lock = acquireDispatchLock(defaultLockPath());
  if (!lock.ok) {
    log('error', 'preflight_failed', { error: lock.error });
    process.exitCode = 4;
    return;
  }
  if (lock.reclaimedStaleLock) {
    log('warn', 'stale_dispatch_lock_reclaimed', { lockPath: defaultLockPath() });
  }

  try {
    const prompt = buildIdentifiersOnlyPrompt(values);
    // Hard guarantee: prompt must not contain multi-line Issue bodies from env.
    if (/MODE: IMPLEMENTATION \(label/.test(prompt)) {
      log('error', 'prompt_contract_violation');
      process.exitCode = 5;
      return;
    }

    if (values.dryRun) {
      log('info', 'dry_run_ok', {
        workspace: workspaceResult.workspace,
        promptLength: prompt.length,
        promptPreview: prompt.slice(0, 180),
      });
      process.exitCode = 0;
      return;
    }

    const runtime = readIssueRuntime(values.repo, values.issueNumber);
    log('info', 'event_runtime', { runtime, deliveryId: values.deliveryId });

    if (runtime === 'cloud') {
      const cloud = cloudLaunchDecision({
        runtime,
        apiKeyPresent: Boolean(process.env.CURSOR_API_KEY),
      });
      log('error', 'cloud_fallback', { ...cloud, deliveryId: values.deliveryId });
      process.exitCode = 10;
      return;
    }

    const binary = resolveAgentBinary();
    if (!binary) {
      log('error', 'cli_binary_missing');
      process.exitCode = 6;
      return;
    }

    const auth = probeCursorCliAuth(binary);
    if (!auth.ok) {
      log('error', 'preflight_failed', { error: auth.error });
      if (auth.error === 'cli_auth_required') {
        const commented = postCliAuthRequiredComment(values.issueNumber);
        if (!commented.ok) {
          log('error', 'cli_auth_comment_failed', { error: commented.error });
        }
      }
      process.exitCode = 9;
      return;
    }

    // never add --yolo / --force

    let localFailures = 0;
    let lastExit = 8;
    while (true) {
      const step = nextEventAction({ localFailures, runtime });
      log('info', 'event_route', { ...step, localFailures, deliveryId: values.deliveryId });
      if (step.action === 'local') {
        const invoked = invokeLocalAgent({
          binary,
          prompt,
          workspace: workspaceResult.workspace,
        });
        if (invoked.ok) {
          process.exitCode = 0;
          return;
        }
        lastExit = invoked.exitCode;
        localFailures += 1;
        continue;
      }
      if (step.action === 'cloud') {
        const cloud = cloudLaunchDecision({
          runtime,
          apiKeyPresent: Boolean(process.env.CURSOR_API_KEY),
        });
        log('error', 'cloud_fallback', { ...cloud, deliveryId: values.deliveryId });
        process.exitCode = 10;
        return;
      }
      process.exitCode = lastExit;
      return;
    }
  } finally {
    lock.release();
  }
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}

export { main };
