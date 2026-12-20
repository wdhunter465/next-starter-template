import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function setup() {
  const tmp = mkdtempSync(path.join(tmpdir(), 'lgfc-takeover-'));
  const home = path.join(tmp, 'home');
  const state = path.join(tmp, 'state');
  mkdirSync(path.join(home, '.cursor'), { recursive: true });
  mkdirSync(state, { recursive: true });
  const ctl = path.join(home, '.cursor/lgfc-wake-ctl.sh');
  writeFileSync(ctl, readFileSync(path.join(root, 'scripts/cursor-wake/lgfc-wake-ctl.sh')));
  chmodSync(ctl, 0o755);
  const loop = path.join(home, '.cursor/lgfc-always-on-loop.sh');
  const watchdog = path.join(home, '.cursor/lgfc-wake-watchdog.sh');
  writeFileSync(loop, '#!/usr/bin/env bash\n# lgfc-always-on-loop.sh\nsleep 30\n');
  writeFileSync(watchdog, '#!/usr/bin/env bash\n# lgfc-wake-watchdog.sh\nsleep 30\n');
  chmodSync(loop, 0o755);
  chmodSync(watchdog, 0o755);
  return { tmp, home, state, ctl };
}

function runStartup(ctx, session, model) {
  writeFileSync(
    path.join(ctx.home, '.cursor/cli-config.json'),
    JSON.stringify({ model: { modelId: 'default', displayModelId: model } }),
  );
  const env = {
    ...process.env,
    HOME: ctx.home,
    LGFC_WAKE_STATE_DIR: ctx.state,
    LGFC_CURSOR_CLI_CONFIG: path.join(ctx.home, '.cursor/cli-config.json'),
  };
  try {
    const stdout = execFileSync('bash', [ctx.ctl, 'startup', '--session', session], {
      env,
      encoding: 'utf8',
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    return { status: error.status ?? 1, stdout: error.stdout || '', stderr: error.stderr || '' };
  }
}

describe('cursor wake takeover (#6223)', () => {
  it('blocks startup when the model is not Auto', () => {
    const ctx = setup();
    const result = runStartup(ctx, 'sess-non-auto', 'composer-2');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/MODEL CHECK FAILED/);
    expect(result.stderr).toMatch(/not Auto/);
  });

  it('stops a prior loop and starts exactly one loop when the model is Auto', () => {
    const ctx = setup();
    const priorChild = spawn('bash', [path.join(ctx.home, '.cursor/lgfc-always-on-loop.sh')], {
      detached: true,
      stdio: 'ignore',
    });
    priorChild.unref();
    const prior = String(priorChild.pid);
    writeFileSync(path.join(ctx.state, 'lgfc-always-on-loop.pid'), `${prior}\n`);
    writeFileSync(path.join(ctx.state, 'lgfc-wake-live-session'), 'session_id=prior-session\n');
    const result = runStartup(ctx, 'sess-auto', 'auto');
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/Takeover complete/);
    expect(result.stdout).toMatch(/started loop pid=/);
    let alive = false;
    try {
      const stat = readFileSync(`/proc/${prior}/stat`, 'utf8');
      alive = !/\) Z /.test(stat);
    } catch {
      alive = false;
    }
    expect(alive).toBe(false);
    const newPid = readFileSync(path.join(ctx.state, 'lgfc-always-on-loop.pid'), 'utf8').trim();
    expect(newPid).toMatch(/^[0-9]+$/);
    expect(newPid).not.toBe(prior);
    try {
      process.kill(Number(newPid), 'SIGTERM');
    } catch {
      // already gone
    }
    try {
      const watchPid = readFileSync(path.join(ctx.state, 'lgfc-wake-watchdog.pid'), 'utf8').trim();
      process.kill(Number(watchPid), 'SIGTERM');
    } catch {
      // watchdog may already have exited
    }
  }, 15000);

  it('verify.sh covers the Auto block and the single-loop takeover', () => {
    const verify = readFileSync(path.join(root, 'scripts/cursor-wake/verify.sh'), 'utf8');
    expect(verify).toMatch(/MODEL CHECK FAILED/);
    expect(verify).toMatch(/takeover stops prior loop/);
    expect(verify).toMatch(/takeover starts exactly one loop/);
    const install = readFileSync(path.join(root, 'scripts/cursor-wake/install.sh'), 'utf8');
    expect(install).toMatch(/startup takeover/);
    expect(install).toMatch(/does not stop or start a loop/);
  });
});
