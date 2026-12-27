// @vitest-environment node
// Startup read gate (#5583 / #5587): ledger coverage, tool classification, gate
// decisions, the hook scripts end to end, and drift between the manifest and
// the digest chain (Claude `startup` group and Cursor `cursor` group).
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  addRange, classifyBash, classifyTool, covers, decide, lineCount, loadManifest, missingFiles, rangeOfRead, receipt,
} from '../scripts/agent-startup/lib.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const manifest = loadManifest(ROOT);
const startup = manifest.groups.startup;
const cursor = manifest.groups.cursor;
const pr = manifest.groups.pr;

function fullLedger(files) {
  const ledger = { sessionId: 's', root: ROOT, files: {} };
  for (const rel of files) addRange(ledger, rel, [1, lineCount(ROOT, rel) + 5]);
  return ledger;
}
const emptyLedger = { sessionId: 's', root: ROOT, files: {} };

describe('manifest', () => {
  it('lists only files that exist', () => {
    for (const rel of [...startup, ...cursor, ...pr]) expect(existsSync(join(ROOT, rel)), rel).toBe(true);
  });

  it('matches the mandatory digest chain for Claude Code (#5584)', () => {
    const digest = readFileSync(join(ROOT, 'docs/ops/ai/STARTUP-DIGEST.md'), 'utf8');
    const agents = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8');
    const named = [
      'AGENTS.md',
      'docs/ops/ai/STARTUP-DIGEST.md',
      'docs/governance/REPOSITORY-AUTHORITY.md',
      'docs/governance/AGENT-TEAM.md',
      'docs/governance/AGENT-EXECUTION.md',
      'docs/ops/ai/CLAUDE-CODE-RULES.md',
    ];
    for (const rel of named) {
      const base = rel.split('/').pop();
      expect(digest.includes(base) || digest.includes(rel), `${base} named in STARTUP-DIGEST`).toBe(true);
      expect(startup, `${rel} in manifest`).toContain(rel);
    }
    expect(agents.includes('STARTUP-DIGEST.md')).toBe(true);
    expect(startup).not.toContain('docs/ops/ai/CORE-RULES.md');
    expect(startup).not.toContain('context.md');
    for (const rel of pr) expect(agents.includes(rel.split('/').pop())).toBe(true);
  });

  it('matches the mandatory digest chain for Cursor (#5587)', () => {
    const digest = readFileSync(join(ROOT, 'docs/ops/ai/STARTUP-DIGEST.md'), 'utf8');
    const named = [
      'AGENTS.md',
      'docs/ops/ai/STARTUP-DIGEST.md',
      'docs/governance/REPOSITORY-AUTHORITY.md',
      'docs/governance/AGENT-TEAM.md',
      'docs/governance/AGENT-EXECUTION.md',
      'docs/ops/ai/CURSOR-RULES.md',
    ];
    for (const rel of named) {
      expect(cursor, `${rel} in cursor group`).toContain(rel);
      const base = rel.split('/').pop();
      expect(digest.includes(base) || digest.includes(rel), `${base} named in STARTUP-DIGEST`).toBe(true);
    }
    expect(cursor).not.toContain('docs/ops/ai/CLAUDE-CODE-RULES.md');
    expect(cursor).not.toContain('docs/ops/ai/CORE-RULES.md');
    expect(cursor).not.toContain('context.md');
    expect(existsSync(join(ROOT, 'scripts/agent-startup/cursor-gate.mjs'))).toBe(true);
    expect(existsSync(join(ROOT, 'scripts/cursor-wake/hooks/lgfc-startup-gate.sh'))).toBe(true);
  });
});

describe('coverage', () => {
  it('counts a file as read only when ranges cover every line', () => {
    expect(covers([[1, 2000]], 318)).toBe(true);
    expect(covers([[1, 100], [101, 318]], 318)).toBe(true);
    expect(covers([[1, 100], [150, 318]], 318)).toBe(false);
    expect(covers([[1, 100]], 318)).toBe(false);
    expect(covers([[20, 400]], 318)).toBe(false);
    expect(covers([], 318)).toBe(false);
  });

  it('derives the range from offset and limit with the Read defaults', () => {
    expect(rangeOfRead({ file_path: 'x' })).toEqual([1, 2000]);
    expect(rangeOfRead({ offset: 65, limit: 70 })).toEqual([65, 134]);
  });

  it('reports a partial read as missing and a full read as complete', () => {
    const partial = { sessionId: 's', root: ROOT, files: {} };
    addRange(partial, 'docs/ops/ai/STARTUP-DIGEST.md', [1, 30]);
    expect(missingFiles(ROOT, manifest, partial, 'startup')).toContain('docs/ops/ai/STARTUP-DIGEST.md');
    expect(missingFiles(ROOT, manifest, fullLedger(startup), 'startup')).toEqual([]);
    expect(receipt(ROOT, manifest, fullLedger(startup))).toMatch(/^STARTUP READ RECEIPT \(startup\): 6\/6 read in full \[[0-9a-f]{8}\]$/);
    expect(receipt(ROOT, manifest, emptyLedger)).toBe('STARTUP READ RECEIPT (startup): 0/6 read in full');
  });
});

describe('classification', () => {
  const cwd = ROOT;
  const mut = (cmd) => classifyBash(cmd, ROOT, cwd);

  it('treats repository and GitHub changes as mutating', () => {
    for (const cmd of [
      'git add -A', 'git commit -m "x"', 'git push -u origin claude/1-x', 'git checkout -b claude/1-x', 'git switch main', 'git merge x',
      'git -C . reset --hard', 'git branch claude/5-x', 'gh api -X POST repos/o/r/issues/1/comments -f body=hi',
      'gh api repos/o/r/issues -f title=x', 'gh api -X DELETE repos/o/r/issues/1/labels/x', 'gh issue comment 1 -b hi',
      'gh pr merge 5', 'echo hi > notes.txt', 'cat a >> docs/x.md', 'sed -i s/a/b/ AGENTS.md', 'rm -f src/a.ts', 'mkdir newdir', 'npm install',
      'cd x && git commit -m y',
    ]) expect(mut(cmd), cmd).not.toBeNull();
  });

  it('allows reads, searches and writes outside the checkout', () => {
    for (const cmd of [
      'git status --short', 'git log --oneline -3', 'git diff', 'git fetch origin main', 'git branch', 'git branch --show-current',
      'gh api repos/o/r/issues/1 --jq .title', 'gh api -X GET search/issues -f q=x', 'gh issue view 5', 'gh pr list', 'ls -la',
      'echo "a > b"', 'echo hi > /tmp/x.txt', 'mkdir -p /tmp/work', 'cp a /tmp/b', 'npm test', 'wc -l AGENTS.md', 'cat > /dev/null',
    ]) expect(mut(cmd), cmd).toBeNull();
  });

  it('flags pull request creation separately', () => {
    expect(mut('gh pr create --title x')?.kind).toBe('pr');
    expect(mut('gh api -X POST repos/o/r/pulls -f title=x')?.kind).toBe('pr');
    expect(mut('gh api -X POST repos/o/r/issues/5/comments -f body=x')?.kind).toBe('github');
  });

  it('classifies file tools and GitHub connector tools', () => {
    expect(classifyTool('Edit', { file_path: join(ROOT, 'AGENTS.md') }, ROOT, cwd)?.kind).toBe('repo');
    expect(classifyTool('Write', { file_path: '/tmp/scratch/a.html' }, ROOT, cwd)).toBeNull();
    expect(classifyTool('Read', { file_path: join(ROOT, 'AGENTS.md') }, ROOT, cwd)).toBeNull();
    expect(classifyTool('mcp__ClaudeAI-GitHub_Connector__issue_write', {}, ROOT, cwd)?.kind).toBe('github');
    expect(classifyTool('mcp__ClaudeAI-GitHub_Connector__add_issue_comment', {}, ROOT, cwd)?.kind).toBe('github');
    expect(classifyTool('mcp__ClaudeAI-GitHub_Connector__create_pull_request', {}, ROOT, cwd)?.kind).toBe('pr');
    expect(classifyTool('mcp__ClaudeAI-GitHub_Connector__issue_read', {}, ROOT, cwd)).toBeNull();
    expect(classifyTool('mcp__ClaudeAI-GitHub_Connector__list_issues', {}, ROOT, cwd)).toBeNull();
    expect(classifyTool('mcp__Gmail__create_draft', {}, ROOT, cwd)).toBeNull();
  });

  it('classifies Cursor Local tool names (#5587)', () => {
    expect(classifyTool('Write', { path: join(ROOT, 'AGENTS.md') }, ROOT, cwd)?.kind).toBe('repo');
    expect(classifyTool('StrReplace', { path: join(ROOT, 'AGENTS.md') }, ROOT, cwd)?.kind).toBe('repo');
    expect(classifyTool('Delete', { path: join(ROOT, 'AGENTS.md') }, ROOT, cwd)?.kind).toBe('repo');
    expect(classifyTool('Shell', { command: 'gh issue comment 1 -b hi' }, ROOT, cwd)?.kind).toBe('github');
    expect(classifyTool('Shell', { command: 'git status' }, ROOT, cwd)).toBeNull();
    expect(classifyTool('MCP:create_pull_request', {}, ROOT, cwd)?.kind).toBe('pr');
    expect(classifyTool('MCP:add_issue_comment', {}, ROOT, cwd)?.kind).toBe('github');
    expect(classifyTool('MCP:list_issues', {}, ROOT, cwd)).toBeNull();
  });
});

describe('decide', () => {
  const edit = { toolName: 'Edit', input: { file_path: join(ROOT, 'AGENTS.md') }, cwd: ROOT, root: ROOT, manifest };

  it('denies a repository change until the startup group is read in full', () => {
    const r = decide({ ...edit, ledger: emptyLedger });
    expect(r.allow).toBe(false);
    expect(r.message).toContain('docs/governance/REPOSITORY-AUTHORITY.md');
    expect(decide({ ...edit, ledger: fullLedger(startup) }).allow).toBe(true);
  });

  it('denies an edit when one startup file is only partly read', () => {
    const ledger = fullLedger(startup);
    ledger.files['docs/governance/AGENT-TEAM.md'] = [[1, 40]];
    const r = decide({ ...edit, ledger });
    expect(r.allow).toBe(false);
    expect(r.message).toContain('AGENT-TEAM.md');
  });

  it('never blocks reads, searches or writes outside the checkout', () => {
    expect(decide({ ...edit, toolName: 'Read', ledger: emptyLedger }).allow).toBe(true);
    expect(decide({ ...edit, toolName: 'Bash', input: { command: 'git status' }, ledger: emptyLedger }).allow).toBe(true);
    expect(decide({ ...edit, toolName: 'Write', input: { file_path: '/tmp/x/a.html' }, ledger: emptyLedger }).allow).toBe(true);
  });

  it('needs the PR group as well before a pull request is opened', () => {
    const pull = { ...edit, toolName: 'Bash', input: { command: 'gh pr create --title x' } };
    const startupOnly = decide({ ...pull, ledger: fullLedger(startup) });
    expect(startupOnly.allow).toBe(false);
    expect(startupOnly.message).toContain('open-task-pr.md');
    expect(decide({ ...pull, ledger: fullLedger([...startup, ...pr]) }).allow).toBe(true);
  });

  it('warn mode allows with a message and off mode allows silently', () => {
    const w = decide({ ...edit, ledger: emptyLedger, mode: 'warn' });
    expect(w.allow).toBe(true);
    expect(w.warn).toContain('STARTUP READ GATE');
    expect(decide({ ...edit, ledger: emptyLedger, mode: 'off' })).toEqual({ allow: true });
  });

  it('uses the cursor group for Cursor Cloud as well as Local (#6225)', () => {
    const write = {
      toolName: 'Write',
      input: { path: join(ROOT, 'AGENTS.md') },
      cwd: ROOT,
      root: ROOT,
      manifest,
      product: 'cursor-cloud',
    };
    const denied = decide({ ...write, ledger: emptyLedger });
    expect(denied.allow).toBe(false);
    expect(denied.message).toContain('CURSOR-RULES.md');
    expect(decide({ ...write, ledger: fullLedger(cursor) }).allow).toBe(true);
    expect(decide({ ...write, ledger: fullLedger(startup) }).allow).toBe(false);
  });

  it('uses the cursor group for Cursor Local (#5587)', () => {
    const write = {
      toolName: 'Write',
      input: { path: join(ROOT, 'AGENTS.md') },
      cwd: ROOT,
      root: ROOT,
      manifest,
      product: 'cursor',
    };
    const denied = decide({ ...write, ledger: emptyLedger });
    expect(denied.allow).toBe(false);
    expect(denied.message).toContain('CURSOR-RULES.md');
    expect(denied.message).toContain('#5587');
    expect(decide({ ...write, ledger: fullLedger(cursor) }).allow).toBe(true);
    const pull = { ...write, toolName: 'Shell', input: { command: 'gh pr create --title x' } };
    expect(decide({ ...pull, ledger: fullLedger(cursor) }).allow).toBe(false);
    expect(decide({ ...pull, ledger: fullLedger([...cursor, ...pr]) }).allow).toBe(true);
  });
});

describe('hooks end to end', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lgfc-gate-test-'));
  const env = { ...process.env, LGFC_STARTUP_LEDGER_DIR: dir, CLAUDE_PROJECT_DIR: ROOT, LGFC_STARTUP_GATE: 'enforce' };
  const run = (script, payload) => spawnSync('node', [join(ROOT, 'scripts/agent-startup', script)], { input: JSON.stringify(payload), env, encoding: 'utf8' });
  const base = { session_id: 'e2e', cwd: ROOT };

  it('denies an edit, accepts reads, then allows the edit', () => {
    const editPayload = { ...base, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: join(ROOT, 'context.md') } };
    const denied = JSON.parse(run('gate.mjs', editPayload).stdout);
    expect(denied.hookSpecificOutput.permissionDecision).toBe('deny');

    let last = '';
    for (const rel of startup) {
      const out = run('record-read.mjs', { ...base, hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: join(ROOT, rel) }, tool_response: {} });
      last = JSON.parse(out.stdout).hookSpecificOutput.additionalContext;
    }
    expect(last).toMatch(/6\/6 read in full \[[0-9a-f]{8}\]/);
    expect(run('gate.mjs', editPayload).stdout).toBe('');
  });

  it('records the cursor group through the Claude hook, so a cloud Cursor session reaches 6/6 (#6343)', () => {
    const payload = (rel) => ({ session_id: 'cloud-cursor', cwd: ROOT, hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: join(ROOT, rel) }, tool_response: {} });
    let last = '';
    for (const rel of cursor) last = JSON.parse(run('record-read.mjs', payload(rel)).stdout).hookSpecificOutput.additionalContext;
    expect(last).toMatch(/6\/6 read in full \[[0-9a-f]{8}\]/);
    const only = JSON.parse(run('record-read.mjs', { ...payload('docs/ops/ai/CURSOR-RULES.md'), session_id: 'cloud-cursor-2' }).stdout).hookSpecificOutput.additionalContext;
    expect(only).toMatch(/Still to read \(cursor\)/);
  });

  it('fails open on bad input and honours off mode', () => {
    const bad = spawnSync('node', [join(ROOT, 'scripts/agent-startup/gate.mjs')], { input: '{not json', env, encoding: 'utf8' });
    expect(bad.status).toBe(0);
    expect(bad.stdout).toBe('');
    const off = spawnSync('node', [join(ROOT, 'scripts/agent-startup/gate.mjs')], {
      input: JSON.stringify({ ...base, session_id: 'fresh', tool_name: 'Edit', tool_input: { file_path: join(ROOT, 'context.md') } }),
      env: { ...env, LGFC_STARTUP_GATE: 'off' }, encoding: 'utf8',
    });
    expect(off.stdout).toBe('');
  });
});

describe('cursor hooks end to end (#5587)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lgfc-cursor-gate-'));
  const env = { ...process.env, LGFC_STARTUP_LEDGER_DIR: dir, LGFC_STARTUP_GATE: 'enforce', LGFC_STARTUP_PRODUCT: 'cursor' };
  const run = (script, payload) => spawnSync('node', [join(ROOT, 'scripts/agent-startup', script)], {
    input: JSON.stringify(payload), env, encoding: 'utf8',
  });
  const base = { conversation_id: 'cursor-e2e', cwd: ROOT };

  it('denies a Write, accepts Reads, then allows the Write', () => {
    const writePayload = {
      ...base,
      hook_event_name: 'preToolUse',
      tool_name: 'Write',
      tool_input: { path: join(ROOT, 'docs/ops/ai/CURSOR-RULES.md') },
    };
    const denied = JSON.parse(run('cursor-gate.mjs', writePayload).stdout);
    expect(denied.permission).toBe('deny');
    expect(denied.agent_message).toContain('#5587');

    let last = '';
    for (const rel of cursor) {
      const out = run('cursor-record-read.mjs', {
        ...base,
        hook_event_name: 'postToolUse',
        tool_name: 'Read',
        tool_input: { path: join(ROOT, rel) },
        tool_output: '{}',
      });
      last = JSON.parse(out.stdout || '{}').additional_context || '';
    }
    expect(last).toMatch(/6\/6 read in full \[[0-9a-f]{8}\]/);
    expect(JSON.parse(run('cursor-gate.mjs', writePayload).stdout).permission).toBe('allow');
  });

  it('records a read whose text contains "true" and "error", and skips a structured error (#6253)', () => {
    const read = (session, toolOutput) => JSON.parse(run('cursor-record-read.mjs', {
      conversation_id: session,
      cwd: ROOT,
      hook_event_name: 'postToolUse',
      tool_name: 'Read',
      tool_input: { path: join(ROOT, 'docs/ops/ai/CURSOR-RULES.md') },
      tool_output: toolOutput,
    }).stdout || '{}').additional_context || '';
    const text = 'Keeping it true. An internal "error" fails open.';
    expect(read('heuristic-ok', JSON.stringify({ is_error: false, content: text }))).toContain('CURSOR-RULES.md read in full');
    expect(read('heuristic-plain', text)).toContain('CURSOR-RULES.md read in full');
    expect(read('heuristic-err', JSON.stringify({ is_error: true, content: 'File not found' }))).toBe('');
  });

  it('logs the decision for each manifest read, shapes only (#6253)', () => {
    const send = (toolOutput) => run('cursor-record-read.mjs', {
      conversation_id: 'decision-log',
      cwd: ROOT,
      hook_event_name: 'postToolUse',
      tool_name: 'Read',
      tool_input: { path: join(ROOT, 'docs/ops/ai/CURSOR-RULES.md') },
      tool_output: toolOutput,
    });
    send('Keeping it true.');
    send(JSON.stringify({ is_error: true, content: 'x' }));
    const lines = readFileSync(join(dir, 'read-decisions.log'), 'utf8').trim().split('\n')
      .map((l) => JSON.parse(l)).filter((l) => l.session === 'decision-log');
    expect(lines.map((l) => l.decision)).toEqual(['recorded', 'skipped: output reports an error']);
    expect(lines[0].output).toBe('string(16)');
    expect(JSON.stringify(lines)).not.toContain('Keeping');
  });

  it('host wrappers resolve the checkout and deny before the ledger is full', () => {
    const gateSh = join(ROOT, 'scripts/cursor-wake/hooks/lgfc-startup-gate.sh');
    chmodSync(gateSh, 0o755);
    const denied = spawnSync(gateSh, {
      input: JSON.stringify({
        conversation_id: 'wrapper-e2e',
        cwd: ROOT,
        tool_name: 'Shell',
        tool_input: { command: 'gh issue comment 1 -b hi' },
      }),
      env: { ...env, LGFC_STARTUP_LEDGER_DIR: mkdtempSync(join(tmpdir(), 'lgfc-cursor-wrap-')) },
      encoding: 'utf8',
    });
    expect(denied.status).toBe(0);
    expect(JSON.parse(denied.stdout).permission).toBe('deny');
  });
});
