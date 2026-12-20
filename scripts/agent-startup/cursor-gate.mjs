#!/usr/bin/env node
// Cursor Local PreToolUse / beforeShellExecution / beforeMCPExecution hook (#5587).
// Denies repository and GitHub changes until the `cursor` group in
// .agents/startup/read-manifest.json has been read in full this session.
// Internal errors fail open. LGFC_STARTUP_GATE=warn|off honoured.

import { readFileSync } from 'node:fs';

import { decide, findRoot, gateMode, loadManifest, readLedger } from './lib.mjs';

function sessionId(input) {
  return input.session_id || input.conversation_id || input.generation_id || 'cursor';
}

function toolName(input) {
  if (input.tool_name) return input.tool_name;
  if (input.command) return 'Shell';
  if (input.mcp_server_name || input.toolName) return `MCP:${input.tool_name || input.toolName || 'unknown'}`;
  return 'Shell';
}

function toolInput(input) {
  if (input.tool_input && typeof input.tool_input === 'object') return input.tool_input;
  if (input.command) return { command: input.command, working_directory: input.working_directory || input.cwd };
  return input;
}

function main() {
  // Local and Cloud Cursor share the `cursor` read group (#6225).
  if (!process.env.LGFC_STARTUP_PRODUCT) process.env.LGFC_STARTUP_PRODUCT = 'cursor';
  else if (String(process.env.LGFC_STARTUP_PRODUCT).toLowerCase() === 'cursor-cloud') {
    process.env.LGFC_STARTUP_PRODUCT = 'cursor';
  }
  const mode = gateMode();
  if (mode === 'off') {
    process.stdout.write(JSON.stringify({ permission: 'allow' }));
    return;
  }
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  const cwd = input.cwd || input.working_directory || process.cwd();
  const root = findRoot(cwd);
  if (!root) {
    process.stdout.write(JSON.stringify({ permission: 'allow' }));
    return;
  }
  const manifest = loadManifest(root);
  const ledger = readLedger(sessionId(input), root);
  const result = decide({
    root,
    manifest,
    ledger,
    toolName: toolName(input),
    input: toolInput(input),
    cwd,
    mode,
    product: 'cursor',
  });
  if (result.warn) process.stderr.write(`${result.warn}\n`);
  if (result.allow) {
    process.stdout.write(JSON.stringify({ permission: 'allow' }));
    return;
  }
  process.stdout.write(JSON.stringify({
    permission: 'deny',
    agent_message: result.message,
    user_message: result.message,
  }));
}

try {
  main();
} catch (error) {
  process.stderr.write(`cursor startup read gate: ignored internal error (${error?.message || error})\n`);
  process.stdout.write(JSON.stringify({ permission: 'allow' }));
}
