// @vitest-environment node
// Claude Code takeover receipt (#6236, parent #6217): the services manifest, validation,
// the receipt line, the warning-only hooks end to end, and drift between the manifest and
// the rules file. The warning never blocks a tool call.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  addRange, lineCount, loadManifest, loadServicesManifest, takeoverReceipt, validateTakeover,
} from '../scripts/agent-startup/lib.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const services = loadServicesManifest(ROOT);
const manifest = loadManifest(ROOT);
const ids = services.services.map((s) => s.id);

describe('services manifest', () => {
  it('has unique ids and the fields every service needs', () => {
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of services.services) {
      for (const k of ['id', 'kind', 'binding', 'cadenceMinutes', 'anchorIssue', 'purpose']) expect(s[k], `${s.id}.${k}`).toBeTruthy();
      expect(s.binding).toBe('session');
    }
  });

  it('every service id appears in the Claude Code rules (drift test)', () => {
    const rules = readFileSync(join(ROOT, 'docs/ops/ai/CLAUDE-CODE-RULES.md'), 'utf8');
    for (const id of ids) expect(rules.includes(`\`${id}\``), `${id} named in CLAUDE-CODE-RULES.md`).toBe(true);
  });

  it('is not part of the read chain and does not widen it', () => {
    for (const group of Object.values(manifest.groups)) expect(group).not.toContain('.agents/startup/services-manifest.json');
  });
});

describe('validateTakeover and the receipt line', () => {
  it('a full, duplicate-free start is complete and carries a hash', () => {
    const check = validateTakeover(services, ids);
    expect(check.complete).toBe(true);
    const line = takeoverReceipt(services, { closed: '5 sessions', stopped: 'none', started: ids });
    expect(line).toMatch(/^TAKEOVER RECEIPT \(claude-code\): closed=5 sessions; stopped=none; started=3\/3 \[[0-9a-f]{8}\]$/);
  });

  it('flags a missing service, an unknown one and a duplicate; no hash then', () => {
    expect(validateTakeover(services, [ids[0]]).warnings.join(' ')).toMatch(/not started/);
    expect(validateTakeover(services, [...ids, 'nope']).warnings.join(' ')).toMatch(/unknown service "nope"/);
    expect(validateTakeover(services, [...ids, ids[0]]).warnings.join(' ')).toMatch(/listed twice/);
    expect(takeoverReceipt(services, { started: [ids[0]] })).not.toMatch(/\[[0-9a-f]{8}\]/);
  });
});

describe('hooks end to end (warning only)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lgfc-takeover-'));
  const env = { ...process.env, LGFC_STARTUP_LEDGER_DIR: dir, CLAUDE_PROJECT_DIR: ROOT, LGFC_STARTUP_GATE: 'enforce', LGFC_STARTUP_PRODUCT: '', LGFC_TAKEOVER_GATE: '' };
  const script = (name) => join(ROOT, 'scripts/agent-startup', name);
  const run = (name, payload, extra = {}) => spawnSync('node', [script(name)], { input: JSON.stringify(payload), env: { ...env, ...extra }, encoding: 'utf8' });

  // A session that has read the whole startup group.
  function readEverything(sessionId) {
    for (const rel of manifest.groups.startup) {
      const r = run('record-read.mjs', {
        session_id: sessionId, cwd: ROOT, tool_name: 'Read',
        tool_input: { file_path: join(ROOT, rel), offset: 1, limit: lineCount(ROOT, rel) + 5 }, tool_response: {},
      });
      expect(r.status).toBe(0);
      if (rel === manifest.groups.startup.at(-1)) return r.stdout;
    }
    return '';
  }
  const edit = (sessionId) => ({ session_id: sessionId, cwd: ROOT, tool_name: 'Edit', tool_input: { file_path: join(ROOT, 'context.md') } });

  it('reminds after the startup read, warns at most 3 times, and never blocks', () => {
    const out = readEverything('t1');
    expect(out).toMatch(/TAKEOVER WARNING/);
    let warned = 0;
    for (let i = 0; i < 5; i += 1) {
      const r = run('gate.mjs', edit('t1'));
      expect(r.status).toBe(0);
      expect(r.stdout).toBe('');
      if (/TAKEOVER WARNING/.test(r.stderr)) warned += 1;
    }
    expect(warned).toBe(3);
  });

  it('records a takeover through the command and then stays quiet', () => {
    readEverything('t2');
    const cmd = spawnSync('node', [script('takeover.mjs'), '--closed', '5 sessions', '--stopped', 'none', '--started', ids.join(',')], {
      cwd: ROOT, env: { ...env, LGFC_TAKEOVER_SESSION: 't2' }, encoding: 'utf8',
    });
    expect(cmd.status).toBe(0);
    expect(cmd.stdout).toMatch(/TAKEOVER RECEIPT \(claude-code\).*started=3\/3 \[[0-9a-f]{8}\]/);
    const status = spawnSync('node', [script('takeover.mjs'), '--status'], { cwd: ROOT, env: { ...env, LGFC_TAKEOVER_SESSION: 't2' }, encoding: 'utf8' });
    expect(status.stdout).toMatch(/TAKEOVER RECEIPT/);
    const gate = run('gate.mjs', edit('t2'));
    expect(gate.status).toBe(0);
    expect(gate.stderr).not.toMatch(/TAKEOVER WARNING/);
  });

  it('a bad record only warns: exit 0 and a warning line', () => {
    readEverything('t3');
    const cmd = spawnSync('node', [script('takeover.mjs'), '--started', 'nope,nope'], { cwd: ROOT, env: { ...env, LGFC_TAKEOVER_SESSION: 't3' }, encoding: 'utf8' });
    expect(cmd.status).toBe(0);
    expect(cmd.stdout).toMatch(/WARNING: unknown service "nope"/);
    expect(cmd.stdout).toMatch(/listed twice/);
  });

  it('is silent for reads, for Cursor, and when switched off', () => {
    readEverything('t4');
    const read = run('gate.mjs', { session_id: 't4', cwd: ROOT, tool_name: 'Read', tool_input: { file_path: join(ROOT, 'context.md') } });
    expect(read.stderr).not.toMatch(/TAKEOVER WARNING/);
    const off = run('gate.mjs', edit('t4'), { LGFC_TAKEOVER_GATE: 'off' });
    expect(off.stderr).not.toMatch(/TAKEOVER WARNING/);
    const cursor = run('gate.mjs', edit('t4'), { LGFC_STARTUP_PRODUCT: 'cursor' });
    expect(cursor.stderr).not.toMatch(/TAKEOVER WARNING/);
  });

  it('the read gate still blocks before the startup files are read (unchanged)', () => {
    const r = run('gate.mjs', edit('t5-unread'));
    expect(r.stdout).toMatch(/STARTUP READ GATE/);
    expect(r.stderr).not.toMatch(/TAKEOVER WARNING/);
  });

  it('the takeover record does not disturb the read-receipt lookup', () => {
    const r = spawnSync('node', [script('record-read.mjs'), '--receipt'], { cwd: ROOT, env, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/STARTUP READ RECEIPT \(startup\)/);
  });
});
