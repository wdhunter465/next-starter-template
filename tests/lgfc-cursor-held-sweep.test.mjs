import fs from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  BLOCKING_LABELS,
  declaresCloudRuntime,
  formatSummary,
  isAdoptable,
  isOperationsInterrupt,
  runSweep,
  selectIssues,
  skipReason,
} from '../scripts/lgfc-cursor-dispatch/held-sweep.mjs';

// #6191: scheduled sweep that wakes Cursor for held, unblocked Issues.
const NOW = Date.parse('2026-12-20T12:00:00Z');
const OLD = '2026-12-19T09:00:00Z';

function issue(number, labels = [], extra = {}) {
  return {
    number,
    state: 'open',
    updated_at: OLD,
    body: '',
    labels: ['agent:cursor', 'stream:immediate', 'status:active', ...labels].map((name) => ({ name })),
    ...extra,
  };
}

describe('skipReason', () => {
  it('accepts a held, unblocked, immediate Cursor Issue', () => {
    expect(skipReason(issue(1), NOW)).toBeNull();
  });

  it('accepts each of the three work labels', () => {
    for (const work of ['status:active', 'status:ready', 'handoff:ready']) {
      const i = issue(1, []);
      i.labels = ['agent:cursor', 'stream:immediate', work].map((name) => ({ name }));
      expect(skipReason(i, NOW)).toBeNull();
    }
  });

  it.each(BLOCKING_LABELS)('skips an Issue carrying %s', (label) => {
    expect(skipReason(issue(1, [label]), NOW)).toBe(`blocked:${label}`);
  });

  it('lists exactly the blocking labels the Issue names', () => {
    expect([...BLOCKING_LABELS].sort()).toEqual(
      ['ops:hold', 'ops:monitoring', 'status:hold', 'wait:dependency', 'wait:product', 'wait:review'].sort(),
    );
  });

  it('skips an Issue outside stream:immediate', () => {
    const i = issue(1);
    i.labels = i.labels.filter((l) => l.name !== 'stream:immediate').concat({ name: 'stream:blocked' });
    expect(skipReason(i, NOW)).toBe('not_stream_immediate');
  });

  it('skips an Issue with no work label', () => {
    const i = issue(1);
    i.labels = i.labels.filter((l) => l.name !== 'status:active');
    expect(skipReason(i, NOW)).toBe('no_work_label');
  });

  it('skips an Issue not routed to Cursor and one with conflicting agent labels', () => {
    const notCursor = issue(1);
    notCursor.labels = [{ name: 'agent:claude' }, { name: 'stream:immediate' }, { name: 'status:active' }];
    expect(skipReason(notCursor, NOW)).toBe('not_cursor');
    expect(skipReason(issue(2, ['agent:claude']), NOW)).toBe('conflicting_agent_labels');
  });

  it('skips a pull request and a closed Issue', () => {
    expect(skipReason(issue(1, [], { pull_request: {} }), NOW)).toBe('pull_request');
    expect(skipReason(issue(2, [], { state: 'closed' }), NOW)).toBe('not_open');
  });

  it('skips an Issue updated in the last 2 hours and takes one updated 2 hours ago', () => {
    const recent = new Date(NOW - 119 * 60 * 1000).toISOString();
    const edge = new Date(NOW - 120 * 60 * 1000).toISOString();
    expect(skipReason(issue(1, [], { updated_at: recent }), NOW)).toBe('updated_within_2h');
    expect(skipReason(issue(2, [], { updated_at: edge }), NOW)).toBeNull();
  });

  it('does not wake a Runtime: cloud Issue', () => {
    expect(declaresCloudRuntime({ body: 'Intro\n\nRuntime: cloud\n' })).toBe(true);
    expect(declaresCloudRuntime({ body: '- **Runtime:** cloud' })).toBe(true);
    expect(declaresCloudRuntime({ body: 'Runtime: local' })).toBe(false);
    expect(declaresCloudRuntime({ body: 'Runtime: either' })).toBe(false);
    expect(declaresCloudRuntime({ body: 'we should move this to the cloud runtime later' })).toBe(false);
    expect(skipReason(issue(1, [], { body: 'Runtime: cloud' }), NOW)).toBe('runtime_cloud');
  });
});

describe('selectIssues', () => {
  it('caps the sweep at 3 and reports the rest as over_cap', () => {
    const issues = [1, 2, 3, 4, 5].map((n) => issue(n, [], { updated_at: `2026-12-1${n}T00:00:00Z` }));
    const { chosen, skipped } = selectIssues(issues, { now: NOW });
    expect(chosen.map((i) => i.number)).toEqual([1, 2, 3]);
    expect(skipped).toEqual([
      { number: 4, reason: 'over_cap' },
      { number: 5, reason: 'over_cap' },
    ]);
  });

  it('orders by oldest updated_at first', () => {
    const issues = [
      issue(10, [], { updated_at: '2026-12-18T00:00:00Z' }),
      issue(11, [], { updated_at: '2026-12-15T00:00:00Z' }),
      issue(12, [], { updated_at: '2026-12-17T00:00:00Z' }),
    ];
    expect(selectIssues(issues, { now: NOW }).chosen.map((i) => i.number)).toEqual([11, 12, 10]);
  });

  it('puts Operations interrupts first, then oldest first', () => {
    const issues = [
      issue(20, [], { updated_at: '2026-12-01T00:00:00Z' }),
      issue(21, ['team:operations', 'ops:priority:3'], { updated_at: '2026-12-18T00:00:00Z' }),
      issue(22, ['team:operations', 'ops:priority:1'], { updated_at: '2026-12-17T00:00:00Z' }),
      issue(23, ['ops:priority:2'], { updated_at: '2026-12-02T00:00:00Z' }),
    ];
    expect(isOperationsInterrupt(issues[3])).toBe(false);
    expect(selectIssues(issues, { now: NOW }).chosen.map((i) => i.number)).toEqual([22, 21, 20]);
  });

  it('breaks an updated_at tie by Issue number and counts every Issue considered', () => {
    const issues = [issue(31), issue(30), issue(32, ['wait:product'])];
    const out = selectIssues(issues, { now: NOW });
    expect(out.considered).toBe(3);
    expect(out.chosen.map((i) => i.number)).toEqual([30, 31]);
    expect(out.skipped).toEqual([{ number: 32, reason: 'blocked:wait:product' }]);
  });
});

function fakeFetch({ healthConclusion = 'success', healthStatus = 200, issues = [], allIssues = null, dispatchStatus = 204 } = {}) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    const respond = (status, body) => ({ ok: status >= 200 && status < 300, status, async json() { return body; } });
    if (url.includes('/lgfc-cursor-runner-health.yml/runs')) {
      return respond(healthStatus, { workflow_runs: healthConclusion ? [{ conclusion: healthConclusion }] : [] });
    }
    if (url.includes('/issues?') && url.includes('labels=')) return respond(200, issues);
    if (url.includes('/issues?')) return respond(200, allIssues ?? issues);
    if (url.includes('/labels')) return respond(200, []);
    if (url.includes('/lgfc-cursor-dispatch.yml/dispatches')) return respond(dispatchStatus, null);
    return respond(404, {});
  };
  return { impl, calls };
}

describe('runSweep', () => {
  it('dispatches nothing and says why when the runner-health result is not success', async () => {
    const { impl, calls } = fakeFetch({ healthConclusion: 'failure', issues: [issue(1)] });
    const result = await runSweep({ token: 't', dryRun: false, now: NOW, fetchImpl: impl });
    expect(result.skippedSweep).toBe('runner_health_not_success:failure');
    expect(result.dispatched).toEqual([]);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    expect(calls.some((c) => c.url.includes('/issues?'))).toBe(false);
    expect(formatSummary(result)).toContain('runner_health_not_success:failure');
  });

  it('dispatches nothing when the runner-health lookup fails or finds no run', async () => {
    const failed = await runSweep({ token: 't', dryRun: false, now: NOW, fetchImpl: fakeFetch({ healthStatus: 403 }).impl });
    expect(failed.skippedSweep).toBe('runner_health_lookup_failed:http_403');
    const none = await runSweep({ token: 't', dryRun: false, now: NOW, fetchImpl: fakeFetch({ healthConclusion: null }).impl });
    expect(none.skippedSweep).toBe('runner_health_no_completed_run');
  });

  it('dry run lists what would be dispatched and sends no dispatch', async () => {
    const { impl, calls } = fakeFetch({ issues: [issue(1), issue(2), issue(3, ['wait:review'])] });
    const result = await runSweep({ token: 't', dryRun: true, now: NOW, fetchImpl: impl });
    expect(result.wouldDispatch).toEqual([1, 2]);
    expect(result.dispatched).toEqual([]);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    expect(formatSummary(result)).toContain('Would dispatch: #1, #2');
  });

  it('live sweep dispatches each chosen Issue once through workflow_dispatch with the confirmation input', async () => {
    const { impl, calls } = fakeFetch({ issues: [1, 2, 3, 4].map((n) => issue(n)) });
    const result = await runSweep({ token: 't', dryRun: false, now: NOW, fetchImpl: impl });
    expect(result.dispatched).toEqual([1, 2, 3]);
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(3);
    expect(new Set(posts.map((p) => p.body.inputs.issue_number)).size).toBe(3);
    for (const post of posts) {
      expect(post.url).toContain('/actions/workflows/lgfc-cursor-dispatch.yml/dispatches');
      expect(post.body.ref).toBe('main');
      expect(post.body.inputs).toMatchObject({ confirmation: 'CURSOR_DISPATCH', dry_run: 'false' });
    }
  });

  it('keeps API calls to a handful per run', async () => {
    const { impl, calls } = fakeFetch({ issues: Array.from({ length: 40 }, (_, i) => issue(i + 1)) });
    await runSweep({ token: 't', dryRun: false, now: NOW, fetchImpl: impl });
    expect(calls.length).toBeLessThanOrEqual(6);
  });

  it('records a refused dispatch as failed, not as dispatched', async () => {
    const { impl } = fakeFetch({ issues: [issue(1)], dispatchStatus: 403 });
    const result = await runSweep({ token: 't', dryRun: false, now: NOW, fetchImpl: impl });
    expect(result.dispatched).toEqual([]);
    expect(result.failed).toEqual([{ number: 1, status: 403 }]);
    expect(formatSummary(result)).toContain('Dispatch refused for #1: HTTP 403');
  });

  it('summary lists skip reasons with the Issue numbers', async () => {
    const { impl } = fakeFetch({ issues: [issue(1), issue(2, ['wait:product']), issue(3, ['status:hold'])] });
    const summary = formatSummary(await runSweep({ token: 't', dryRun: true, now: NOW, fetchImpl: impl }));
    expect(summary).toContain('Issues considered: 3');
    expect(summary).toContain('`blocked:wait:product` (1): #2');
    expect(summary).toContain('`blocked:status:hold` (1): #3');
  });
});

function unassigned(number, labels = [], extra = {}) {
  return {
    number,
    state: 'open',
    updated_at: OLD,
    body: '',
    labels: ['stream:immediate', 'status:active', ...labels].map((name) => ({ name })),
    ...extra,
  };
}

describe('adopting unassigned Issues (#6228)', () => {
  it('isAdoptable accepts only unowned, immediate, unblocked, idle work', () => {
    expect(isAdoptable(unassigned(1), NOW)).toBe(true);
    expect(isAdoptable(unassigned(1, ['agent:claude']), NOW)).toBe(false);
    expect(isAdoptable(unassigned(1, ['wait:product']), NOW)).toBe(false);
    expect(isAdoptable(unassigned(1, [], { pull_request: {} }), NOW)).toBe(false);
    expect(isAdoptable(unassigned(1, [], { body: 'Runtime: cloud' }), NOW)).toBe(false);
    expect(isAdoptable(unassigned(1, [], { updated_at: '2026-12-20T11:30:00Z' }), NOW)).toBe(false);
    const noWork = unassigned(1);
    noWork.labels = [{ name: 'stream:immediate' }];
    expect(isAdoptable(noWork, NOW)).toBe(false);
  });

  it('live sweep labels one unassigned Issue agent:cursor, then dispatches it', async () => {
    const { impl, calls } = fakeFetch({ issues: [], allIssues: [unassigned(5), unassigned(6)] });
    const result = await runSweep({ token: 't', dryRun: false, now: NOW, fetchImpl: impl });
    expect(result.adopted).toEqual([5]);
    expect(result.dispatched).toEqual([5]);
    const label = calls.find((c) => c.url.includes('/issues/5/labels'));
    expect(label.body).toEqual({ labels: ['agent:cursor'] });
    expect(calls.some((c) => c.url.includes('/issues/6/labels'))).toBe(false);
  });

  it('adopts only with spare capacity under the cap of 3', async () => {
    const held = [1, 2, 3].map((n) => issue(n));
    const { impl, calls } = fakeFetch({ issues: held, allIssues: [unassigned(9)] });
    const result = await runSweep({ token: 't', dryRun: false, now: NOW, fetchImpl: impl });
    expect(result.dispatched).toEqual([1, 2, 3]);
    expect(result.adopted).toEqual([]);
    expect(calls.some((c) => c.url.includes('/labels'))).toBe(false);
  });

  it('dry run adopts nothing and the summary carries the wait:product digest', async () => {
    const { impl, calls } = fakeFetch({ issues: [], allIssues: [unassigned(5), unassigned(7, ['wait:product', 'agent:claude'])] });
    const result = await runSweep({ token: 't', dryRun: true, now: NOW, fetchImpl: impl });
    expect(result.wouldAdopt).toEqual([5]);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    const summary = formatSummary(result);
    expect(summary).toContain('Would adopt (unassigned): #5');
    expect(summary).toContain('wait:product digest for Product Authority (1): #7');
  });

  it('does not dispatch an Issue whose adopt label call was refused', async () => {
    const calls = [];
    const base = fakeFetch({ issues: [], allIssues: [unassigned(5)] });
    const impl = async (url, init = {}) => {
      if (url.includes('/labels')) {
        calls.push(url);
        return { ok: false, status: 403, async json() { return {}; } };
      }
      return base.impl(url, init);
    };
    const result = await runSweep({ token: 't', dryRun: false, now: NOW, fetchImpl: impl });
    expect(result.adopted).toEqual([]);
    expect(result.dispatched).toEqual([]);
    expect(result.failed).toEqual([{ number: 5, status: 403 }]);
  });
});

describe('workflow file', () => {
  const workflow = fs.readFileSync('.github/workflows/lgfc-cursor-held-sweep.yml', 'utf8');
  const dispatch = fs.readFileSync('.github/workflows/lgfc-cursor-dispatch.yml', 'utf8');

  it('runs hourly at a minute other than 0 and on manual dispatch with a dry_run input', () => {
    const cron = workflow.match(/cron:\s*"([^"]+)"/)?.[1] ?? '';
    const [minute, hour] = cron.split(' ');
    expect(hour).toBe('*');
    expect(minute).not.toBe('0');
    expect(minute).toMatch(/^\d+$/);
    expect(workflow).toMatch(/workflow_dispatch:\s*\n\s+inputs:\s*\n\s+dry_run:/);
  });

  it('uses only the workflow token, with the narrowest permissions the dispatch needs', () => {
    expect(workflow).not.toMatch(/secrets\./);
    expect(workflow).toMatch(/permissions:\s*\n\s+contents: read\s*\n(?:\s+#.*\n)?\s+actions: write\s*\n(?:\s+#.*\n)?\s+issues: write/);
    expect(workflow).toContain('runs-on: ubuntu-latest');
  });

  it('serializes sweeps, labels only to adopt (#6228) and never comments', () => {
    expect(workflow).toMatch(/group: lgfc-cursor-held-sweep/);
    expect(workflow).toMatch(/cancel-in-progress: false/);
    const script = fs.readFileSync('scripts/lgfc-cursor-dispatch/held-sweep.mjs', 'utf8');
    expect(script).not.toMatch(/\/comments/);
    expect(script.match(/\/labels/g)).toHaveLength(1);
  });

  it('leaves the per-Issue concurrency group of lgfc-cursor-dispatch unchanged (#5275)', () => {
    expect(dispatch).toContain('group: lgfc-cursor-dispatch-${{ github.event.issue.number || github.run_id }}');
  });
});
