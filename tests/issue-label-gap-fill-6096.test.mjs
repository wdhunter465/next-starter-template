import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STREAM_LABEL,
  DEFAULT_TEAM_LABEL,
  TRIAGE_LABEL,
  GAP_ALERT_THRESHOLD,
  hasMarker,
  planIssueGapFill,
  shouldRaiseOpsAlert,
} from '../scripts/ci/issue-label-gap-fill.mjs';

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
