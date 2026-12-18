import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_STREAM_LABEL,
  DEFAULT_TEAM_LABEL,
  TRIAGE_LABEL,
  GAP_ALERT_THRESHOLD,
  RATE_LIMIT_MAX_DELAY_MS,
  RATE_LIMIT_MAX_RETRIES,
  createApi,
  hasMarker,
  isRateLimited,
  main,
  planIssueGapFill,
  rateLimitDelayMs,
  shouldRaiseOpsAlert,
} from '../scripts/ci/issue-label-gap-fill.mjs';

function fakeResponse(status, headers = {}, body = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => lower[name.toLowerCase()] ?? null },
    json: async () => body,
  };
}

describe('issue label gap fill (#6096)', () => {
  it('adds team:operations and a missing_team comment when no team label', () => {
    const plan = planIssueGapFill({ state: 'open', labels: ['status:ready', 'stream:immediate'] });
    expect(plan.addLabels).toEqual([DEFAULT_TEAM_LABEL, TRIAGE_LABEL]);
    expect(plan.comments).toHaveLength(1);
    expect(plan.comments[0].kind).toBe('missing_team');
    expect(plan.comments[0].body).toContain('<!-- issue-label-gap-fill:missing_team -->');
    expect(plan.filled).toBe(true);
  });

  it('leaves a single team label unchanged', () => {
    const plan = planIssueGapFill({ state: 'open', labels: ['team:engineering', 'stream:immediate'] });
    expect(plan).toMatchObject({ addLabels: [], comments: [], filled: false, flagged: false });
  });

  it('flags multi-team without removing labels', () => {
    const plan = planIssueGapFill({
      state: 'open',
      labels: ['team:engineering', 'team:operations', 'stream:immediate'],
    });
    expect(plan.addLabels).toEqual([]);
    expect(plan.comments[0].kind).toBe('multi_team');
    expect(plan.flagged).toBe(true);
    expect(plan.filled).toBe(false);
  });

  it('adds stream:immediate and a missing_stream comment when no stream label', () => {
    expect(DEFAULT_STREAM_LABEL).toBe('stream:immediate');
    const plan = planIssueGapFill({ state: 'open', labels: ['team:operations'] });
    expect(plan.addLabels).toEqual(['stream:immediate']);
    expect(plan.comments).toHaveLength(1);
    expect(plan.comments[0].kind).toBe('missing_stream');
    expect(plan.comments[0].body).toContain('<!-- issue-label-gap-fill:missing_stream -->');
    expect(plan.filled).toBe(true);
    expect(plan.reportOnly).toEqual([]);
  });

  it('fills team and stream together when both are missing', () => {
    const plan = planIssueGapFill({ state: 'open', labels: [] });
    expect(plan.addLabels).toEqual([DEFAULT_TEAM_LABEL, TRIAGE_LABEL, 'stream:immediate']);
    expect(plan.comments.map((c) => c.kind)).toEqual(['missing_team', 'missing_stream']);
    expect(plan.filled).toBe(true);
  });

  it('flags multi-stream without removing labels', () => {
    const plan = planIssueGapFill({
      state: 'open',
      labels: ['team:operations', 'stream:immediate', 'stream:blocked'],
    });
    expect(plan.addLabels).toEqual([]);
    expect(plan.comments[0].kind).toBe('multi_stream');
    expect(plan.flagged).toBe(true);
  });

  it('skips closed Issues', () => {
    const plan = planIssueGapFill({ state: 'closed', labels: [] });
    expect(plan.filled).toBe(false);
    expect(plan.addLabels).toEqual([]);
  });

  it('comments once per kind via marker', () => {
    const comments = [{ body: 'x <!-- issue-label-gap-fill:missing_team --> y' }];
    expect(hasMarker(comments, 'missing_team')).toBe(true);
    expect(hasMarker(comments, 'multi_team')).toBe(false);
  });

  it('raises an ops alert on failure or high gap volume', () => {
    expect(shouldRaiseOpsAlert({ failure: 'boom', filledCount: 0, flaggedCount: 0 })).toBe(true);
    expect(shouldRaiseOpsAlert({ filledCount: GAP_ALERT_THRESHOLD, flaggedCount: 1 })).toBe(true);
    expect(shouldRaiseOpsAlert({ filledCount: 1, flaggedCount: 1 })).toBe(false);
  });

  it('workflow covers on-open, schedule, and dispatch with issues:write', () => {
    const workflow = readFileSync('.github/workflows/issue-label-gap-fill.yml', 'utf8');
    expect(workflow).toMatch(/types:\s*\[opened,\s*reopened\]/);
    expect(workflow).toContain("cron: '*/30 * * * *'");
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toContain('issues: write');
    expect(workflow).toContain('node scripts/ci/issue-label-gap-fill.mjs');
    const script = readFileSync('scripts/ci/issue-label-gap-fill.mjs', 'utf8');
    expect(script).not.toContain("method: 'PATCH'");
    expect(script).not.toContain("method: 'DELETE'");
  });
});

describe('issue label gap fill API spend cap (#6153)', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...savedEnv };
    vi.restoreAllMocks();
  });

  it('treats 429 and rate-limit 403 as retryable, but not a permission 403', () => {
    expect(isRateLimited(fakeResponse(429))).toBe(true);
    expect(isRateLimited(fakeResponse(403, { 'x-ratelimit-remaining': '0' }))).toBe(true);
    expect(isRateLimited(fakeResponse(403, { 'retry-after': '30' }))).toBe(true);
    expect(isRateLimited(fakeResponse(403, { 'x-ratelimit-remaining': '4000' }))).toBe(false);
    expect(isRateLimited(fakeResponse(500))).toBe(false);
  });

  it('backs off by Retry-After, then reset, then exponential, capped', () => {
    expect(rateLimitDelayMs(fakeResponse(429, { 'retry-after': '5' }), 0)).toBe(5000);
    expect(rateLimitDelayMs(fakeResponse(429, { 'retry-after': '9999' }), 0)).toBe(RATE_LIMIT_MAX_DELAY_MS);
    const nowMs = 1_000_000_000_000;
    const reset = fakeResponse(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(nowMs / 1000 + 10) });
    expect(rateLimitDelayMs(reset, 0, { nowMs })).toBe(10000);
    expect(rateLimitDelayMs(fakeResponse(429), 0)).toBe(2000);
    expect(rateLimitDelayMs(fakeResponse(429), 1)).toBe(4000);
    expect(rateLimitDelayMs(fakeResponse(429), 10)).toBe(RATE_LIMIT_MAX_DELAY_MS);
  });

  it('retries a rate-limited call and returns the later success', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(fakeResponse(429, { 'retry-after': '1' }))
      .mockResolvedValueOnce(fakeResponse(200, {}, { number: 7 }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const api = createApi({ token: 't', repository: 'o/r', fetchImpl, sleep });
    await expect(api('/issues/7')).resolves.toEqual({ number: 7 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1000);
  });

  it('stops after the retry limit and does not retry a permission 403', async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const limited = vi.fn().mockResolvedValue(fakeResponse(429));
    await expect(createApi({ token: 't', repository: 'o/r', fetchImpl: limited, sleep })('/x')).rejects.toThrow('HTTP 429');
    expect(limited).toHaveBeenCalledTimes(RATE_LIMIT_MAX_RETRIES + 1);

    const denied = vi.fn().mockResolvedValue(fakeResponse(403, { 'x-ratelimit-remaining': '4000' }));
    await expect(createApi({ token: 't', repository: 'o/r', fetchImpl: denied, sleep })('/x')).rejects.toThrow('HTTP 403');
    expect(denied).toHaveBeenCalledTimes(1);
  });

  it('stops retrying once the per-run wait budget is spent', async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn().mockResolvedValue(fakeResponse(429, { 'retry-after': '60' }));
    const api = createApi({ token: 't', repository: 'o/r', fetchImpl, sleep, maxTotalWaitMs: 90000 });
    await expect(api('/x')).rejects.toThrow('HTTP 429');
    expect(sleep).toHaveBeenCalledTimes(1);
    await expect(api('/y')).rejects.toThrow('HTTP 429');
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('event path reads only the one Issue and never lists open Issues', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gap-fill-'));
    const eventPath = join(dir, 'event.json');
    writeFileSync(eventPath, JSON.stringify({ issue: { number: 42 } }));
    Object.assign(process.env, {
      GITHUB_TOKEN: 't',
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_EVENT_NAME: 'issues',
      GITHUB_EVENT_PATH: eventPath,
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const apiImpl = vi.fn(async (path) =>
      path === '/issues/42' ? { number: 42, state: 'open', labels: ['team:engineering', 'stream:immediate'] } : null,
    );
    await main({ apiImpl });
    expect(apiImpl.mock.calls.map(([path]) => path)).toEqual(['/issues/42']);
  });

  it('ops alert lookup is one filtered call, not a full open-Issue listing', () => {
    const script = readFileSync('scripts/ci/issue-label-gap-fill.mjs', 'utf8');
    expect(script).toContain("'/issues?state=open&labels=ops-exception&per_page=100'");
    const ensure = script.slice(script.indexOf('async function ensureOpsAlert'), script.indexOf('async function processOneIssue'));
    expect(ensure).not.toContain('listOpenIssues(');
  });
});
