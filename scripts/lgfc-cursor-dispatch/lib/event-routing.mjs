/**
 * Per-event Cursor routing (#6226 / #6217).
 *
 * Each wake is independent: Local, retry Local once, then Cloud only when the
 * source Issue authorizes `Runtime: cloud` or `Runtime: either`. The next event
 * starts at Local again. One failure never reroutes later events.
 */

export const LOCAL_ATTEMPTS = 2;

/**
 * Runtime declared on its own line in the Issue body.
 * Omitted runtime is Local (CURSOR-RUNTIME-ROUTING default).
 * @returns {'local' | 'cloud' | 'either'}
 */
export function parseIssueRuntime(body) {
  const text = String(body || '');
  if (/^\s*(?:[-*]\s*)?\**runtime\**\s*:\s*\**\s*either\b/im.test(text)) return 'either';
  if (/^\s*(?:[-*]\s*)?\**runtime\**\s*:\s*\**\s*cloud\b/im.test(text)) return 'cloud';
  return 'local';
}

export function cloudAuthorized(runtime) {
  return runtime === 'cloud' || runtime === 'either';
}

/**
 * Next action for one event after `localFailures` completed Local attempts.
 * `localFailures` 0 means start Local. After 1 failure, retry Local. After 2,
 * Cloud only when authorized; otherwise stop this event.
 */
export function nextEventAction({ localFailures = 0, runtime = 'local' } = {}) {
  const failures = Number(localFailures) || 0;
  if (runtime === 'cloud') {
    return { action: 'cloud', attempt: 1, reason: 'runtime_cloud_skips_local' };
  }
  if (failures < LOCAL_ATTEMPTS) {
    return {
      action: 'local',
      attempt: failures + 1,
      reason: failures === 0 ? 'event_starts_at_local' : 'local_retry_once',
    };
  }
  if (cloudAuthorized(runtime)) {
    return { action: 'cloud', attempt: LOCAL_ATTEMPTS + 1, reason: 'local_exhausted_cloud_authorized' };
  }
  return { action: 'stop', attempt: LOCAL_ATTEMPTS, reason: 'local_exhausted_runtime_local' };
}

/**
 * Cloud cannot summon Local without a repository Cloud launch path.
 * No Cursor Cloud API secret is provisioned; do not invent one.
 */
export function cloudLaunchDecision({ runtime, apiKeyPresent = false } = {}) {
  if (!cloudAuthorized(runtime)) {
    return { launch: false, reason: 'runtime_local_cloud_forbidden' };
  }
  if (!apiKeyPresent) {
    return { launch: false, reason: 'cloud_invoke_not_configured' };
  }
  return { launch: false, reason: 'cloud_launch_path_undefined' };
}
