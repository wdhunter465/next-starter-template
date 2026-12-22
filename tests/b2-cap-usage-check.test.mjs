import { describe, expect, it, vi } from 'vitest';
import {
  alertLevel,
  alertMarker,
  buildReport,
  classifyB2Refusal,
  dailyBudgetBytes,
  ESCALATION_TITLE,
  escalateIfNeeded,
  parseUsageCsv,
  REPORTS_UNAVAILABLE_TITLE,
  runCheck,
  usagePercent,
  utcDateString,
} from '../scripts/ops/b2-cap-usage-check.mjs';

describe('dailyBudgetBytes / usagePercent / alertLevel', () => {
  it('converts the $1/day cap at $0.01/GB into 100 GB', () => {
    expect(dailyBudgetBytes()).toBe(100 * 1e9);
  });

  it('computes percent and thresholds', () => {
    const budget = dailyBudgetBytes();
    expect(usagePercent(70 * 1e9, budget)).toBeCloseTo(0.7, 5);
    expect(alertLevel(0.69)).toBe('none');
    expect(alertLevel(0.7)).toBe('warn');
    expect(alertLevel(0.9)).toBe('critical');
    expect(alertLevel(null)).toBe('none');
  });
});

describe('parseUsageCsv', () => {
  it('prefers the account row (empty bucket_id) for downloaded_bytes', () => {
    const csv = [
      'account_id,bucket_id,bucket_name,date,downloaded_bytes,downloaded_gb',
      'acc1,buck1,LouGehrigFanClub,2026-12-05,1000,0.000001',
      'acc1,,,2026-12-05,75000000000,75',
    ].join('\n');
    expect(parseUsageCsv(csv)).toEqual({
      date: '2026-12-05',
      downloaded_bytes: 75000000000,
      bucket_count: 1,
    });
  });

  it('falls back to downloaded_gb when bytes are missing', () => {
    const csv = 'date,downloaded_gb,bucket_id\n2026-12-05,12,\n';
    expect(parseUsageCsv(csv).downloaded_bytes).toBe(12 * 1e9);
  });
});

describe('classifyB2Refusal', () => {
  it('detects download_cap language', () => {
    expect(classifyB2Refusal('AccessDenied', 'daily download cap exceeded')).toBe('download_cap');
    expect(classifyB2Refusal('AccessDenied', 'forbidden')).toBe('permission');
  });
});

describe('runCheck', () => {
  const env = {
    B2_KEY_ID: 'key',
    B2_APP_KEY: 'secret',
    B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
    B2_BUCKET: 'LouGehrigFanClub',
  };

  it('alerts critical when the usage report is at 90%+', async () => {
    const csv = [
      'bucket_id,date,downloaded_bytes',
      ',2026-12-06,95000000000',
    ].join('\n');
    const spawnImpl = (cmd, args) => {
      const joined = args.join(' ');
      if (joined.includes('list-objects-v2') && joined.includes('b2-reports-')) {
        return {
          status: 0,
          stdout: JSON.stringify({ Contents: [{ Key: '2026-12-06/usage.account-acc.csv' }] }),
          stderr: '',
        };
      }
      if (joined.includes('s3') && joined.includes('cp')) {
        return { status: 0, stdout: csv, stderr: '' };
      }
      if (joined.includes('list-objects-v2') && joined.includes('LouGehrigFanClub')) {
        return { status: 0, stdout: JSON.stringify({ Contents: [{ Key: 'a.jpg' }] }), stderr: '' };
      }
      if (joined.includes('presign')) {
        return { status: 0, stdout: 'https://b2.test/a.jpg?X=1\n', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: `unexpected ${joined}` };
    };
    const fetchImpl = async (url) => {
      if (String(url).includes('authorize')) {
        return Response.json({ accountId: 'acc' });
      }
      return new Response(null, { status: 206 });
    };
    const result = await runCheck({
      env,
      now: new Date('2026-12-06T13:00:00Z'),
      fetchImpl,
      spawnImpl,
      authorizeImpl: async () => ({ accountId: 'acc' }),
    });
    expect(result.level).toBe('critical');
    expect(result.reportsReadable).toBe(true);
    expect(result.percent).toBeGreaterThanOrEqual(0.9);
    expect(result.report).toContain('Alert level: critical');
  });

  it('treats a live download_cap refusal as 100%', async () => {
    const spawnImpl = (cmd, args) => {
      const joined = args.join(' ');
      if (joined.includes('b2-reports-')) {
        return { status: 1, stdout: '', stderr: 'NoSuchBucket' };
      }
      if (joined.includes('list-objects-v2')) {
        return { status: 0, stdout: JSON.stringify({ Contents: [{ Key: 'a.jpg' }] }), stderr: '' };
      }
      if (joined.includes('presign')) {
        return { status: 0, stdout: 'https://b2.test/a.jpg\n', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: joined };
    };
    const fetchImpl = async () =>
      new Response('<Error><Message>daily download cap exceeded</Message></Error>', { status: 403 });
    const result = await runCheck({
      env,
      now: new Date('2026-12-06T13:00:00Z'),
      fetchImpl,
      spawnImpl,
      authorizeImpl: async () => ({ accountId: 'acc' }),
    });
    expect(result.probe.at_cap).toBe(true);
    expect(result.level).toBe('critical');
    expect(result.reportsReadable).toBe(false);
  });

  it('passes when reports are unreadable and the live probe is not at cap', async () => {
    const spawnImpl = (cmd, args) => {
      const joined = args.join(' ');
      if (joined.includes('b2-reports-')) {
        return { status: 1, stdout: '', stderr: 'NoSuchBucket' };
      }
      if (joined.includes('list-objects-v2')) {
        return { status: 0, stdout: JSON.stringify({ Contents: [{ Key: 'a.jpg' }] }), stderr: '' };
      }
      if (joined.includes('presign')) {
        return { status: 0, stdout: 'https://b2.test/a.jpg\n', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: joined };
    };
    const fetchImpl = async () => new Response(null, { status: 206 });
    const result = await runCheck({
      env,
      now: new Date('2026-12-06T13:00:00Z'),
      fetchImpl,
      spawnImpl,
      authorizeImpl: async () => ({ accountId: 'acc' }),
    });
    expect(result.reportsReadable).toBe(false);
    expect(result.probe.at_cap).toBe(false);
    expect(result.level).toBe('none');
    expect(result.ok).toBe(true);
  });
});

describe('escalateIfNeeded (decision B #6023)', () => {
  it('does not open REPORTS_UNAVAILABLE when reports are unreadable and level is none', async () => {
    const summaries = [];
    const escalateImpl = vi.fn(async () => ({ action: 'create', issue: 1 }));
    const outcome = await escalateIfNeeded(
      {
        reportsReadable: false,
        level: 'none',
        percent: null,
        report: '## B2 download cap usage check\n- Usage source: unavailable',
        probe: { at_cap: false },
      },
      {
        escalate: true,
        escalateImpl,
        findOpenIssueImpl: vi.fn(async () => null),
        appendSummaryImpl: (text) => summaries.push(text),
      },
    );
    expect(outcome).toEqual({ escalated: false });
    expect(escalateImpl).not.toHaveBeenCalled();
    expect(summaries.some((line) => line.includes('Usage reports unavailable'))).toBe(true);
    expect(REPORTS_UNAVAILABLE_TITLE).toContain('usage reports not readable');
  });

  it('still escalates when the live probe is at cap even if reports are unreadable', async () => {
    const escalateImpl = vi.fn(async (args) => ({ action: 'create', issue: 99, ...args }));
    const outcome = await escalateIfNeeded(
      {
        reportsReadable: false,
        level: 'critical',
        percent: 1,
        report: '## B2 download cap usage check\n- Live probe at_cap: yes',
        probe: { at_cap: true },
      },
      {
        escalate: true,
        escalateImpl,
        findOpenIssueImpl: vi.fn(async () => null),
        appendSummaryImpl: () => {},
      },
    );
    expect(outcome.escalated).toBe(true);
    expect(escalateImpl).toHaveBeenCalledTimes(1);
    expect(escalateImpl.mock.calls[0][0].title).toBe(ESCALATION_TITLE);
    expect(escalateImpl.mock.calls[0][0].labels).toContain('ops:priority:1');
  });

  it('still escalates 70%/90% thresholds when reports are readable', async () => {
    const escalateImpl = vi.fn(async (args) => ({ action: 'create', issue: 42, ...args }));
    const outcome = await escalateIfNeeded(
      {
        reportsReadable: true,
        level: 'warn',
        percent: 0.72,
        report: '## B2 download cap usage check\n- Alert level: warn',
        probe: { at_cap: false },
      },
      {
        escalate: true,
        escalateImpl,
        findOpenIssueImpl: vi.fn(async () => null),
        appendSummaryImpl: () => {},
      },
    );
    expect(outcome.escalated).toBe(true);
    expect(escalateImpl).toHaveBeenCalledTimes(1);
    expect(escalateImpl.mock.calls[0][0].labels).toContain('ops:priority:2');
  });
});

describe('markers and report', () => {
  it('builds a stable marker', () => {
    expect(alertMarker('warn', 0.72)).toBe('<!-- b2-cap-usage:level=warn;pct=0.720 -->');
  });

  it('includes paid-plan and cap facts in the report', () => {
    const text = buildReport({
      checkedAt: '2026-12-06T13:00:00.000Z',
      budgetBytes: dailyBudgetBytes(),
      usage: { ok: true, key: '2026-12-06/usage.account-acc.csv', downloaded_bytes: 1 },
      probe: { at_cap: false, reason: 'ok', status: 206 },
      level: 'none',
      percent: 0.01,
      caps: { capUsd: 1, pricePerGbUsd: 0.01, monthlyMaxUsd: 60 },
    });
    expect(text).toContain('credit card added 2026-12-05');
    expect(text).toContain('$1/day');
    expect(utcDateString(new Date('2026-12-06T13:00:00Z'))).toBe('2026-12-06');
  });
});

import { readAccessLogsForDate, splitAccessLogLine, sumDownloadBytes } from '../scripts/ops/b2-cap-usage-check.mjs';

describe('access log usage (#6031)', () => {
  const get = (bytes) => `owner bucket [22/Dec/2026:15:00:00 +0000] 203.0.113.9 req 0123456789abcdef0123 REST.GET.OBJECT photos/1.jpg "GET /bucket/photos/1.jpg HTTP/1.1" 200 - ${bytes} 99 1 1 "-" "agent/1.0" - x y z TLSv1.2 - -`;
  const head = 'owner bucket [22/Dec/2026:15:00:01 +0000] 203.0.113.9 req 0123456789abcdef0123 REST.HEAD.OBJECT photos/1.jpg "HEAD /bucket/photos/1.jpg HTTP/1.1" 200 - - 99 1 1 "-" "agent/1.0" - x y z TLSv1.2 - -';

  it('keeps quoted and bracketed parts whole', () => {
    const f = splitAccessLogLine(get(500));
    expect(f[2]).toBe('22/Dec/2026:15:00:00 +0000');
    expect(f[6]).toBe('REST.GET.OBJECT');
    expect(f[8]).toBe('GET /bucket/photos/1.jpg HTTP/1.1');
    expect(f[11]).toBe('500');
  });

  it('sums bytes sent on GET downloads only', () => {
    expect(sumDownloadBytes([get(500), get(1500), head, ''].join('\n'))).toEqual({ bytes: 2000, gets: 2, lines: 3 });
  });

  it('reads the day folder with the read-only log key and sums it', () => {
    const calls = [];
    const spawnImpl = (cmd, args, opts) => {
      calls.push({ args, key: opts.env.AWS_ACCESS_KEY_ID });
      if (args[0] === 's3api') {
        return { status: 0, stdout: JSON.stringify({ Contents: [{ Key: 'access-logs/ACC/us/B/2026/12/22/f1' }, { Key: 'access-logs/ACC/us/B/2026/12/21/f0' }] }) };
      }
      return { status: 0, stdout: get(1000) };
    };
    const env = { B2_LOGS_KEY_ID: 'logs-id', B2_LOGS_APP_KEY: 'logs-secret', B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com' };
    const out = readAccessLogsForDate('2026-12-22', { env, spawnImpl });
    expect(out).toMatchObject({ ok: true, source: 'access_logs', downloaded_bytes: 1000, files: 1, partial: true });
    expect(calls.every((c) => c.key === 'logs-id')).toBe(true);
    expect(calls.some((c) => c.args.includes('s3://lougehrigfanclub-access-logs/access-logs/ACC/us/B/2026/12/22/f1'))).toBe(true);
  });

  it('reports a missing log key instead of guessing', () => {
    expect(readAccessLogsForDate('2026-12-22', { env: {}, spawnImpl: () => { throw new Error('no'); } })).toEqual({ ok: false, reason: 'logs_key_missing' });
  });
});
