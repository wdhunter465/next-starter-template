#!/usr/bin/env node
// Cursor Local postToolUse hook for Read (#5587): records which lines of each
// cursor-manifest file this session has read, and injects ledger progress.
// `node scripts/agent-startup/cursor-record-read.mjs --receipt [pr]` prints the receipt.

import { readFileSync } from 'node:fs';

import {
  addRange, findRoot, gateMode, isReadInFull, latestLedger, loadManifest, missingFiles, rangeOfRead,
  readLedger, receipt, relInRoot, toolPath, writeLedger,
} from './lib.mjs';

function sessionId(input) {
  return input.session_id || input.conversation_id || input.generation_id || 'cursor';
}

/**
 * A read failed only when the payload says so in a structured field. The output
 * also carries the file text, so pattern-matching it dropped every read of a file
 * containing "true" or "error" (#6253).
 */
function readFailed(output) {
  let value = output;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return /^\s*error\b/i.test(value);
    }
  }
  return Boolean(value && typeof value === 'object' && (value.is_error === true || value.error));
}

function emit(text) {
  process.stdout.write(JSON.stringify({ additional_context: text }));
}

function main() {
  if (!process.env.LGFC_STARTUP_PRODUCT) process.env.LGFC_STARTUP_PRODUCT = 'cursor';
  else if (String(process.env.LGFC_STARTUP_PRODUCT).toLowerCase() === 'cursor-cloud') {
    process.env.LGFC_STARTUP_PRODUCT = 'cursor';
  }
  const args = process.argv.slice(2);
  if (args[0] === '--receipt') {
    const root = findRoot(process.cwd());
    if (!root) { process.stdout.write('No read manifest found.\n'); return; }
    const manifest = loadManifest(root);
    const ledger = latestLedger(root) || { sessionId: 'none', root, files: {} };
    for (const g of ['cursor', ...(args[1] === 'pr' ? ['pr'] : [])]) {
      process.stdout.write(`${receipt(root, manifest, ledger, g)}\n`);
      const miss = missingFiles(root, manifest, ledger, g);
      if (miss.length) process.stdout.write(`Not yet read in full: ${miss.join(', ')}\n`);
    }
    return;
  }

  if (gateMode() === 'off') return;
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  if (String(input.tool_name || '') !== 'Read') return;
  const cwd = input.cwd || process.cwd();
  const root = findRoot(cwd);
  if (!root) return;
  const manifest = loadManifest(root);
  const rel = relInRoot(root, toolPath(input.tool_input) || toolPath(input));
  const all = [...(manifest.groups.cursor || []), ...(manifest.groups.pr || [])];
  if (!rel || !all.includes(rel)) return;
  if (readFailed(input.tool_output)) return;

  const ledger = readLedger(sessionId(input), root);
  addRange(ledger, rel, rangeOfRead(input.tool_input || input));
  writeLedger(ledger);

  const group = (manifest.groups.cursor || []).includes(rel) ? 'cursor' : 'pr';
  const state = isReadInFull(root, ledger, rel) ? 'read in full' : 'only partly read: read the remaining lines';
  const miss = missingFiles(root, manifest, ledger, group);
  const tail = miss.length ? `Still to read (${group}): ${miss.join(', ')}.` : receipt(root, manifest, ledger, group);
  emit(`Startup read ledger (cursor): ${rel} ${state}. ${tail}`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`cursor startup read ledger: ignored internal error (${error?.message || error})\n`);
}
