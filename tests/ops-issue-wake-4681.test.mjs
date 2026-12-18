import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  ESCALATION_MARKER,
  WAKE_MARKER,
  callSummary,
  commentPagesNeeded,
  escalationComment,
  evaluateIssue,
  gh,
  ghJson,
  isTransientGhError,
  parseArgs,
  planCommentFetches,
  planPosts,
  wakeComment,
} from '../scripts/ops/ops-issue-wake.mjs';

const T0 = Date.parse('2026-11-15T12:00:00Z');
const minutes = (n) => new Date(T0 + n * 60_000).toISOString();

const issue = (over = {}) => ({
  number: 5300,
  state: 'open',
  created_at: minutes(-5),
  labels: [{ name: 'team:operations' }, { name: 'ops-exception' }],
  ...over,
});
const wake = (at) => ({ body: `${WAKE_MARKER}\n## OPERATIONS WAKE`, created_at: minutes(at), user: { login: 'github-actions[bot]' } });
const person = (at, login = 'wdhunter465', body = 'On it.') => ({ body, created_at: minutes(at), user: { login } });
const evaluate = (args) => evaluateIssue({ now: T0, ...args });

describe('ops issue wake (#4681): the wake', () => {
  it('wakes a new, unclaimed Operations Issue that has no wake comment', () => {
    expect(evaluate({ issue: issue() })).toEqual({ action: 'wake', reason: 'no_wake_comment' });
  });

  it('wakes an Issue the failure watcher opened (built-in token, no human comment)', () => {
    const watcher = issue({ labels: [{ name: 'team:operations' }, { name: 'ops-runtime-failure' }] });
    expect(evaluate({ issue: watcher, comments: [] }).action).toBe('wake');
  });

  it('never wakes twice: a wake comment already there means no new wake', () => {
    expect(evaluate({ issue: issue(), comments: [wake(-4)] }).action).toBe('none');
  });

  it('does not wake an Issue someone already claimed with an agent label', () => {
    expect(evaluate({ issue: issue({ labels: [{ name: 'team:operations' }, { name: 'agent:cursor' }] }) })).toEqual({ action: 'none', reason: 'already_claimed' });
  });

  it.each([
    ['a closed Issue', { state: 'closed' }, 'closed'],
    ['an Issue without team:operations', { labels: [{ name: 'team:engineering' }] }, 'not_operations'],
    ['an ops:monitoring Issue', { labels: [{ name: 'team:operations' }, { name: 'ops:monitoring' }] }, 'non_interrupt_label'],
    ['an ops:hold Issue', { labels: [{ name: 'team:operations' }, { name: 'ops:hold' }] }, 'non_interrupt_label'],
    ['a pull request', { pull_request: {} }, 'pull_request'],
    ['an Issue older than the age cap', { created_at: minutes(-60 * 24 * 8) }, 'too_old'],
  ])('takes no action on %s', (_name, over, reason) => {
    expect(evaluate({ issue: issue(over) })).toEqual({ action: 'none', reason });
  });
});

describe('ops issue wake (#4681): acknowledgement and escalation', () => {
  it('stays quiet inside the window', () => {
    expect(evaluate({ issue: issue(), comments: [wake(-29)] })).toEqual({ action: 'none', reason: 'inside_window' });
  });

  it('escalates once the window has passed with no acknowledgement', () => {
    expect(evaluate({ issue: issue(), comments: [wake(-31)] })).toEqual({ action: 'escalate', reason: 'not_acknowledged_in_window' });
    expect(evaluate({ issue: issue(), comments: [wake(-30)] }).action).toBe('escalate');
  });

  it('does not escalate when a person or agent commented after the wake', () => {
    expect(evaluate({ issue: issue(), comments: [wake(-40), person(-20)] })).toEqual({ action: 'none', reason: 'acknowledged_by_comment' });
  });

  it('a comment from before the wake does not count as an acknowledgement', () => {
    expect(evaluate({ issue: issue(), comments: [person(-50), wake(-40)] }).action).toBe('escalate');
  });

  it('does not escalate when an agent label was set', () => {
    const claimed = issue({ labels: [{ name: 'team:operations' }, { name: 'agent:claude' }] });
    expect(evaluate({ issue: claimed, comments: [wake(-40)] })).toEqual({ action: 'none', reason: 'acknowledged_by_label' });
  });

  it('does not escalate a closed Issue', () => {
    expect(evaluate({ issue: issue({ state: 'closed' }), comments: [wake(-40)] }).reason).toBe('closed');
  });

  it('escalates only once', () => {
    const escalation = { body: `${ESCALATION_MARKER}\n## OPERATIONS ESCALATION`, created_at: minutes(-5), user: { login: 'github-actions[bot]' } };
    expect(evaluate({ issue: issue(), comments: [wake(-40), escalation] })).toEqual({ action: 'none', reason: 'already_escalated' });
  });

  it('ignores the bot for acknowledgement, whatever it says', () => {
    const noise = { body: 'Post-merge verification pending', created_at: minutes(-20), user: { login: 'github-actions[bot]' } };
    expect(evaluate({ issue: issue(), comments: [wake(-40), noise] }).action).toBe('escalate');
  });

  it('honors a custom window', () => {
    expect(evaluate({ issue: issue(), comments: [wake(-10)], windowMinutes: 5 }).action).toBe('escalate');
    expect(evaluate({ issue: issue(), comments: [wake(-10)], windowMinutes: 15 }).action).toBe('none');
  });

  it('rejects a bad clock instead of guessing', () => {
    expect(() => evaluateIssue({ issue: issue(), now: 'not a time' })).toThrow(/now must be a time/);
  });
});

describe('ops issue wake (#4681): comments and planning', () => {
  it('the wake comment names both holders and grants nothing', () => {
    const body = wakeComment(issue());
    expect(body.startsWith(WAKE_MARKER)).toBe(true);
    expect(body).toMatch(/#5300/);
    expect(body).toMatch(/Cursor/);
    expect(body).toMatch(/@claude/);
    expect(body).toMatch(/does not assign, approve, decide or grant authority/);
  });

  it('the escalation comment mentions the secondary holder and changes nothing', () => {
    const body = escalationComment(issue(), 30);
    expect(body.startsWith(ESCALATION_MARKER)).toBe(true);
    expect(body).toMatch(/OPERATIONS ESCALATION/);
    expect(body).toMatch(/30 minutes/);
    expect(body).toMatch(/Nothing was assigned, relabeled or changed/);
  });

  it('plans the oldest unacknowledged Issue first and caps the posts per run', () => {
    const items = [5, 4, 3, 2, 1].map((n) => ({ issue: issue({ number: 6000 + n, created_at: minutes(-n * 3) }), comments: [] }));
    const { planned, deferred } = planPosts({ items, now: T0, maxPosts: 3 });
    expect(planned.map((p) => p.number)).toEqual([6005, 6004, 6003]);
    expect(deferred).toEqual([6002, 6001]);
  });

  it('plans nothing when everything is acknowledged or closed', () => {
    const items = [
      { issue: issue({ number: 1, state: 'closed' }), comments: [] },
      { issue: issue({ number: 2 }), comments: [wake(-40), person(-10)] },
    ];
    expect(planPosts({ items, now: T0 })).toEqual({ planned: [], deferred: [] });
  });
});

describe('ops issue wake (#4681): command line', () => {
  it('defaults to a read-only scan with the documented 30 minute window', () => {
    expect(parseArgs([])).toMatchObject({ mode: 'scan', windowMinutes: 30, maxAgeDays: 7, maxPosts: 5, maxCommentFetches: 20 });
  });

  it('accepts a comment fetch cap and rejects a non-positive one', () => {
    expect(parseArgs(['--max-comment-fetches=8']).maxCommentFetches).toBe(8);
    expect(() => parseArgs(['--max-comment-fetches=0'])).toThrow(/positive/);
  });

  it('rejects unknown arguments, another repository, bad modes and non-positive numbers', () => {
    expect(() => parseArgs(['--force'])).toThrow(/Unknown argument/);
    expect(() => parseArgs(['--repo=someone/else'])).toThrow(/locked/);
    expect(() => parseArgs(['--mode=delete'])).toThrow(/scan or apply/);
    expect(() => parseArgs(['--window-minutes=0'])).toThrow(/positive/);
    expect(() => parseArgs(['--max-posts=abc'])).toThrow(/positive/);
  });
});

describe('ops issue wake (#4681): GitHub API retry handling', () => {
  it('classifies transient GitHub API failures', () => {
    expect(isTransientGhError({ stderr: 'gh: No server is currently available to service your request. (HTTP 503)' })).toBe(true);
    expect(isTransientGhError({ stderr: 'gh: API rate limit exceeded for installation (HTTP 403)' })).toBe(true);
    expect(isTransientGhError({ stderr: 'gh: Too Many Requests (HTTP 429)' })).toBe(true);
    expect(isTransientGhError({ stderr: 'gh: Resource not accessible by integration (HTTP 403)' })).toBe(false);
  });

  it('retries transient gh failures before succeeding', () => {
    const calls = [];
    const transient = new Error('Command failed');
    transient.stderr = 'gh: No server is currently available to service your request. (HTTP 503)';
    const result = gh(['api', 'repos/wdhunter465/next-starter-template/issues'], undefined, {
      maxAttempts: 3,
      sleep: (ms) => calls.push(['sleep', ms]),
      execFile: (...args) => {
        calls.push(['exec', args[1]]);
        if (calls.filter(([kind]) => kind === 'exec').length === 1) throw transient;
        return '[]';
      },
    });

    expect(result).toBe('[]');
    expect(calls).toEqual([
      ['exec', ['api', 'repos/wdhunter465/next-starter-template/issues']],
      ['sleep', 500],
      ['exec', ['api', 'repos/wdhunter465/next-starter-template/issues']],
    ]);
  });

  it('does not retry permanent authorization failures', () => {
    const permanent = new Error('Command failed');
    permanent.stderr = 'gh: Resource not accessible by integration (HTTP 403)';
    let execCount = 0;
    expect(() => gh(['api', 'repos/wdhunter465/next-starter-template/issues'], undefined, {
      sleep: () => {
        throw new Error('sleep should not be called');
      },
      execFile: () => {
        execCount += 1;
        throw permanent;
      },
    })).toThrow(/Command failed/);
    expect(execCount).toBe(1);
  });
});

describe('ops issue wake (#6149): GitHub API budget', () => {
  const claimed = (n) => issue({ number: n, comments: 4, labels: [{ name: 'team:operations' }, { name: 'agent:cursor' }] });
  const old = (n) => issue({ number: n, comments: 9, created_at: minutes(-60 * 24 * 8) });
  const monitoring = (n) => issue({ number: n, comments: 2, labels: [{ name: 'team:operations' }, { name: 'ops:monitoring' }] });
  const fresh = (n, comments, at = -5) => issue({ number: n, comments, created_at: minutes(at) });
  const window = { now: T0, windowMinutes: 30, maxAgeDays: 7 };

  it('reads no comments for an Issue the list alone decides', () => {
    for (const i of [claimed(1), old(2), monitoring(3), issue({ number: 4, state: 'closed', comments: 3 })]) {
      expect(commentPagesNeeded({ issue: i, ...window })).toBe(0);
    }
  });

  it('reads no comments for an unclaimed Issue with zero comments, and still wakes it', () => {
    const i = fresh(5, 0);
    expect(commentPagesNeeded({ issue: i, ...window })).toBe(0);
    const { decided, fetch } = planCommentFetches({ issues: [i], ...window });
    expect(fetch).toEqual([]);
    expect(planPosts({ items: decided.map((x) => ({ issue: x, comments: [] })), ...window }).planned.map((p) => p.action)).toEqual(['wake']);
  });

  it('reads comments for an unclaimed recent Issue that has comments, one page per 100', () => {
    expect(commentPagesNeeded({ issue: fresh(6, 1), ...window })).toBe(1);
    expect(commentPagesNeeded({ issue: fresh(7, 250), ...window })).toBe(3);
    expect(commentPagesNeeded({ issue: issue({ number: 8 }), ...window })).toBe(1);
  });

  it('keeps escalation coverage: a woken, unacknowledged Issue is still read and escalated', () => {
    const i = fresh(9, 1, -60);
    const { fetch } = planCommentFetches({ issues: [i], ...window });
    expect(fetch.map((x) => x.number)).toEqual([9]);
    expect(planPosts({ items: [{ issue: i, comments: [wake(-40)] }], ...window }).planned[0].action).toBe('escalate');
  });

  it('caps comment pages per run, oldest Issue first, and defers the rest', () => {
    const issues = [fresh(10, 1, -10), fresh(11, 1, -40), fresh(12, 150, -30), claimed(13), fresh(14, 1, -20)];
    const { decided, fetch, deferred } = planCommentFetches({ issues, ...window, maxCommentFetches: 3 });
    expect(decided.map((x) => x.number)).toEqual([13]);
    expect(fetch.map((x) => x.number)).toEqual([11, 12]);
    expect(deferred).toEqual([14, 10]);
  });

  it('bounds the calls of a run like the #6144 measurement: 56 Issues, 1 list page, no comment reads', () => {
    const issues = Array.from({ length: 56 }, (_, n) => (n % 2 ? claimed(100 + n) : old(100 + n)));
    const { fetch } = planCommentFetches({ issues, ...window });
    expect(fetch).toEqual([]);
  });

  it('counts each page it reads as one API call', () => {
    const counter = { pages: 0 };
    const rows = ghJson('repos/x/issues', counter, () => JSON.stringify([[{ id: 1 }, { id: 2 }], [{ id: 3 }]]));
    expect(rows).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(counter.pages).toBe(2);
    ghJson('repos/x/issues/1/comments', counter, () => '[]');
    expect(counter.pages).toBe(3);
  });

  it('records the calls per run', () => {
    expect(callSummary({ listPages: 1, commentPages: 4, posts: 2 })).toBe('GitHub API calls this run: 7 (issue list pages 1, comment pages 4, posts 2)');
  });
});

describe('ops issue wake (#4681): the workflow', () => {
  const workflow = fs.readFileSync('.github/workflows/ops-issue-wake.yml', 'utf8');

  it('runs on a schedule, on issue open and label, and by hand', () => {
    expect(workflow).toMatch(/cron: '\*\/15 \* \* \* \*'/);
    expect(workflow).toMatch(/types: \[opened, labeled\]/);
    expect(workflow).toMatch(/workflow_dispatch:/);
  });

  it('can only comment: the token has issues write and contents read, and nothing else', () => {
    const permissions = workflow.match(/^permissions:\n((?:  .+\n)+)/m)[1];
    expect(permissions.trim().split('\n').map((l) => l.trim()).sort()).toEqual(['contents: read', 'issues: write']);
  });

  it('applies on the schedule and the issue trigger, and scans by default when run by hand', () => {
    expect(workflow).toMatch(/github\.event_name == 'workflow_dispatch' && github\.event\.inputs\.mode \|\| 'apply'/);
    expect(workflow).toMatch(/default: 'scan'/);
  });

  it('caps comment reads per run (#6149)', () => {
    expect(workflow).toMatch(/--max-comment-fetches=20/);
  });

  it('serializes runs so two sweeps cannot post the same wake', () => {
    expect(workflow).toMatch(/group: ops-issue-wake\n\s+cancel-in-progress: false/);
  });

  it('runs only in this repository and only for Operations Issues on the issue trigger', () => {
    expect(workflow).toMatch(/github\.repository == 'wdhunter465\/next-starter-template'/);
    expect(workflow).toMatch(/contains\(github\.event\.issue\.labels\.\*\.name, 'team:operations'\)/);
  });

  it('never uses a pull_request trigger or a secret', () => {
    expect(workflow).not.toMatch(/pull_request/);
    expect(workflow).not.toMatch(/secrets\./);
  });
});
