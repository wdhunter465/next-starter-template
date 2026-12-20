#!/usr/bin/env node
// PreToolUse hook (#5583): deny repository and GitHub changes until the startup
// files in .agents/startup/read-manifest.json have been read in full this session.
// Internal errors fail open with a warning so a broken script cannot block an
// Operations interrupt. LGFC_STARTUP_GATE=warn logs without blocking; =off disables.

import { readFileSync } from 'node:fs';

import { classifyTool, decide, findRoot, gateMode, loadManifest, readLedger, shouldWarnTakeover, takeoverReminder } from './lib.mjs';

function main() {
  const mode = gateMode();
  if (mode === 'off') return;
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  const root = findRoot(input.cwd);
  if (!root) return;
  const manifest = loadManifest(root);
  const ledger = readLedger(input.session_id, root);
  const result = decide({ root, manifest, ledger, toolName: input.tool_name, input: input.tool_input, cwd: input.cwd, mode });
  if (result.warn) process.stderr.write(`${result.warn}\n`);
  if (result.allow) {
    // Takeover receipt (#6236): warning only, at most 3 times a session, never blocks.
    const classified = classifyTool(input.tool_name, input.tool_input, root, input.cwd);
    if (shouldWarnTakeover({ root, manifest, ledger, sessionId: input.session_id, product: process.env.LGFC_STARTUP_PRODUCT, classified })) {
      process.stderr.write(`${takeoverReminder()}\n`);
    }
    return;
  }
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: result.message,
    },
  }));
}

try {
  main();
} catch (error) {
  process.stderr.write(`startup read gate: ignored internal error (${error?.message || error})\n`);
}
