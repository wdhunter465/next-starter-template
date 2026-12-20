#!/usr/bin/env node
// Claude Code takeover receipt (#6236, parent #6217). Warning only: this never exits non-zero
// for a bad or incomplete record, so it cannot block a session.
//
//   node scripts/agent-startup/takeover.mjs --closed "<sessions>" --stopped "<ids|none>" --started "id1,id2"
//   node scripts/agent-startup/takeover.mjs --status     (print the receipt for this session, or say none)
//   node scripts/agent-startup/takeover.mjs --list       (print the manifest's service ids)
//
// The session is the one that most recently wrote a read ledger (same method as record-read.mjs --receipt).

import { findRoot, latestLedger, loadServicesManifest, readTakeover, takeoverReceipt, validateTakeover, writeTakeover } from './lib.mjs';

function arg(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? String(args[i + 1] ?? '') : null;
}

function main() {
  const args = process.argv.slice(2);
  const root = findRoot(process.cwd());
  if (!root) { process.stdout.write('No read manifest found; takeover not recorded.\n'); return; }
  const services = loadServicesManifest(root);

  if (args.includes('--list')) {
    for (const s of services.services) process.stdout.write(`${s.id}\t${s.kind}\tevery ${s.cadenceMinutes} min\t${s.anchorIssue}\n`);
    return;
  }

  const ledger = latestLedger(root);
  const sessionId = process.env.LGFC_TAKEOVER_SESSION || ledger?.sessionId;
  if (!sessionId) { process.stdout.write('No startup read ledger yet: run startup first. Takeover not recorded.\n'); return; }

  if (args.includes('--status')) {
    const rec = readTakeover(sessionId);
    process.stdout.write(rec ? `${takeoverReceipt(services, rec)}\n` : 'No takeover recorded this session.\n');
    return;
  }

  const record = { closed: arg(args, '--closed') || 'none', stopped: arg(args, '--stopped') || 'none', started: arg(args, '--started') || '' };
  const check = validateTakeover(services, record.started);
  writeTakeover(sessionId, { ...record, started: check.started });
  for (const w of check.warnings) process.stdout.write(`WARNING: ${w}\n`);
  process.stdout.write(`${takeoverReceipt(services, { ...record, started: check.started })}\n`);
}

try {
  main();
} catch (error) {
  process.stdout.write(`takeover receipt: ignored internal error (${error?.message || error})\n`);
}
