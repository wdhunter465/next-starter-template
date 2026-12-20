import { describe, expect, it } from 'vitest';
import {
  cloudAuthorized,
  cloudLaunchDecision,
  nextEventAction,
  parseIssueRuntime,
} from '../scripts/lgfc-cursor-dispatch/lib/event-routing.mjs';

describe('per-event Cursor routing (#6226)', () => {
  it('defaults omitted runtime to local', () => {
    expect(parseIssueRuntime('')).toBe('local');
    expect(parseIssueRuntime('Runtime: local')).toBe('local');
  });

  it('reads cloud and either from the Issue body', () => {
    expect(parseIssueRuntime('Intro\n\nRuntime: cloud\n')).toBe('cloud');
    expect(parseIssueRuntime('- Runtime: either')).toBe('either');
  });

  it('starts every event at Local', () => {
    expect(nextEventAction({ localFailures: 0, runtime: 'local' })).toMatchObject({
      action: 'local',
      attempt: 1,
    });
    expect(nextEventAction({ localFailures: 0, runtime: 'either' }).action).toBe('local');
    expect(nextEventAction({ localFailures: 0, runtime: 'cloud' })).toMatchObject({
      action: 'cloud',
      reason: 'runtime_cloud_skips_local',
    });
  });

  it('retries Local once after the first failure', () => {
    expect(nextEventAction({ localFailures: 1, runtime: 'local' })).toMatchObject({
      action: 'local',
      attempt: 2,
      reason: 'local_retry_once',
    });
  });

  it('does not send a Runtime: local Issue to Cloud after two Local failures', () => {
    expect(nextEventAction({ localFailures: 2, runtime: 'local' })).toMatchObject({
      action: 'stop',
      reason: 'local_exhausted_runtime_local',
    });
    expect(cloudAuthorized('local')).toBe(false);
  });

  it('considers Cloud only when the Issue authorizes cloud or either', () => {
    expect(nextEventAction({ localFailures: 2, runtime: 'either' }).action).toBe('cloud');
    expect(nextEventAction({ localFailures: 2, runtime: 'cloud' }).action).toBe('cloud');
  });

  it('does not launch Cloud without a configured Cloud path', () => {
    expect(cloudLaunchDecision({ runtime: 'either', apiKeyPresent: false })).toEqual({
      launch: false,
      reason: 'cloud_invoke_not_configured',
    });
    expect(cloudLaunchDecision({ runtime: 'local', apiKeyPresent: true }).reason).toBe(
      'runtime_local_cloud_forbidden',
    );
  });

  it('does not keep Cloud sticky: a new event starts at Local again', () => {
    const afterFailure = nextEventAction({ localFailures: 2, runtime: 'either' });
    expect(afterFailure.action).toBe('cloud');
    const nextEvent = nextEventAction({ localFailures: 0, runtime: 'either' });
    expect(nextEvent).toMatchObject({ action: 'local', attempt: 1, reason: 'event_starts_at_local' });
  });
});
