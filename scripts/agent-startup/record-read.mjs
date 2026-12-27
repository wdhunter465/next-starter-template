#!/usr/bin/env node
// PostToolUse hook for the Read tool (#5583): records which lines of each
// startup-manifest file this session has read, and tells the agent what is left.
// `node scripts/agent-startup/record-read.mjs --receipt [pr]` prints the current receipt.

import { readFileSync } from 'node:fs';

import {
  addRange, findRoot, gateMode, isReadInFull, latestLedger, loadManifest, missingFiles, rangeOfRead, readLedger,
  readTakeover, receipt, relInRoot, takeoverMode, takeoverReminder, writeLedger,
} from './lib.mjs';

function emit(text) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }));
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--receipt') {
    const root = findRoot(process.cwd());
    if (!root) { process.stdout.write('No read manifest found.\n'); return; }
    const manifest = loadManifest(root);
    const ledger = latestLedger(root) || { sessionId: 'none', root, files: {} };
    const extra = args[1] === 'pr' ? ['pr'] : args[1] === 'cursor' ? ['cursor'] : [];
    for (const g of ['startup', ...extra]) {
      process.stdout.write(`${receipt(root, manifest, ledger, g)}\n`);
      const miss = missingFiles(root, manifest, ledger, g);
      if (miss.length) process.stdout.write(`Not yet read in full: ${miss.join(', ')}\n`);
    }
    return;
  }

  if (gateMode() === 'off') return;
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  if (input.tool_name !== 'Read') return;
  const root = findRoot(input.cwd);
  if (!root) return;
  const manifest = loadManifest(root);
  const rel = relInRoot(root, input.tool_input?.file_path);
  const all = [...(manifest.groups.startup || []), ...(manifest.groups.cursor || []), ...(manifest.groups.pr || [])];
  if (!rel || !all.includes(rel)) return;
  const response = input.tool_response;
  if (response && (response.is_error || response.error)) return;

  const ledger = readLedger(input.session_id, root);
  addRange(ledger, rel, rangeOfRead(input.tool_input));
  writeLedger(ledger);

  // A file in several groups counts for the first match; CURSOR-RULES.md is cursor-only (cloud Cursor, #6343).
  const group = (manifest.groups.startup || []).includes(rel) ? 'startup' : (manifest.groups.cursor || []).includes(rel) ? 'cursor' : 'pr';
  const state = isReadInFull(root, ledger, rel) ? 'read in full' : 'only partly read: read the remaining lines';
  const miss = missingFiles(root, manifest, ledger, group);
  let tail = miss.length ? `Still to read (${group}): ${miss.join(', ')}.` : receipt(root, manifest, ledger, group);
  // Takeover receipt (#6236): a reminder only, once the Claude Code startup group is complete.
  if (group === 'startup' && !miss.length && takeoverMode() !== 'off' && !readTakeover(input.session_id)) tail += ` ${takeoverReminder()}`;
  emit(`Startup read ledger: ${rel} ${state}. ${tail}`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`startup read ledger: ignored internal error (${error?.message || error})\n`);
}
