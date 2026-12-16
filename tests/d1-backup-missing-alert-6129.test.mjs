import { describe, expect, it } from 'vitest';
import {
  evaluateBackupFreshness,
  hoursSince,
  latestSuccessfulRun,
} from '../scripts/ops/d1-backup-missing-alert-6129.mjs';

describe('latestSuccessfulRun', () => {
  it('returns the newest successful run and ignores failures', () => {
    const latest = latestSuccessfulRun([
      { conclusion: 'failure', updatedAt: '2026-12-16T20:00:00Z', url: 'fail' },
      { conclusion: 'success', updatedAt: '2026-12-15T09:00:00Z', url: 'old' },
      { conclusion: 'success', updatedAt: '2026-12-16T09:00:00Z', url: 'new' },
    ]);
    expect(latest?.url).toBe('new');
  });
});

describe('evaluateBackupFreshness', () => {
  const now = new Date('2026-12-16T21:00:00.000Z');

  it('is fresh when a success landed inside 26 hours', () => {
    const result = evaluateBackupFreshness(
      [{ conclusion: 'success', updatedAt: '2026-12-16T09:00:00.000Z' }],
      now,
      26,
    );
    expect(result.fresh).toBe(true);
  });

  it('alerts when the latest success is older than 26 hours', () => {
    const result = evaluateBackupFreshness(
      [{ conclusion: 'success', updatedAt: '2026-12-15T10:00:00.000Z' }],
      now,
      26,
    );
    expect(result.fresh).toBe(false);
    expect(result.ageHours).toBeGreaterThan(26);
  });

  it('alerts when no successful run exists', () => {
    const result = evaluateBackupFreshness([{ conclusion: 'failure', updatedAt: '2026-12-16T09:00:00.000Z' }], now, 26);
    expect(result.fresh).toBe(false);
    expect(result.reason).toMatch(/no successful/);
  });
});

describe('hoursSince', () => {
  it('returns null for an unusable timestamp', () => {
    expect(hoursSince('not-a-date')).toBeNull();
  });
});
