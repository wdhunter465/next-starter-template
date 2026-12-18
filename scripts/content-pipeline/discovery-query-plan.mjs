// Query plan and cursor for hourly Gehrig discovery (#4787).
// A missing or corrupt cursor returns to the first step. A rate limit or a source
// error repeats the same step. Zero results advances. The plan is the only bound.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLAN_PATH = join(dirname(fileURLToPath(import.meta.url)), 'gehrig-discovery-query-plan.json');
const PRE_1931_END = '1930-12-31';

// #6081: loc.gov is off for discovery. These sources send no request unless DISCOVERY_ENABLE_LOC=true.
export const LOC_SOURCES = ['loc', 'chroniclingamerica'];
export const LOC_OFF_MESSAGE = 'loc.gov discovery is off (#6081); set DISCOVERY_ENABLE_LOC=true to opt in';

export function locDiscoveryEnabled(env = process.env) {
  return String(env.DISCOVERY_ENABLE_LOC ?? '').trim().toLowerCase() === 'true';
}

export function loadQueryPlan(path = PLAN_PATH, { includeLoc = locDiscoveryEnabled() } = {}) {
  const plan = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(plan.steps) || plan.steps.length === 0) throw new Error('Discovery query plan has no steps');
  if (!includeLoc) plan.steps = plan.steps.filter((step) => !LOC_SOURCES.includes(step.source));
  return plan;
}

export function resolveCursor(raw, plan) {
  const start = { version: 1, index: 0, reset: true };
  let parsed = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return start;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return start;
    }
  }
  if (!parsed || typeof parsed !== 'object') return start;
  if (parsed.version !== 1 || !Number.isInteger(parsed.index) || parsed.index < 0 || parsed.index >= plan.steps.length) return start;
  return { version: 1, index: parsed.index, reset: false };
}

export function stepAt(plan, cursor) {
  const resolved = cursor && cursor.version === 1 && Number.isInteger(cursor.index) ? cursor : resolveCursor(cursor, plan);
  const step = plan.steps[resolved.index];
  return { ...step, dateEnd: step.pre1931 ? plan.dateEnd || PRE_1931_END : null, index: resolved.index, reset: Boolean(resolved.reset) };
}

export function cursorAfter(plan, cursor, outcome) {
  const resolved = resolveCursor(cursor, plan);
  if (outcome === 'rate_limited' || outcome === 'source_error') return { version: 1, index: resolved.index };
  const next = (resolved.index + 1) % plan.steps.length;
  return { version: 1, index: next };
}

// #5225: the hourly run is stateless. The step for a given hour is the hour number (UTC, since the epoch)
// modulo the plan length, so a failed or rate-limited step simply comes round again one cycle later and no
// cursor needs to be stored between runs.
export function stepForHour(plan, when = new Date()) {
  const ms = when instanceof Date ? when.getTime() : Date.parse(when);
  if (!Number.isFinite(ms)) throw new Error('stepForHour needs a valid date');
  const hour = Math.floor(ms / 3_600_000);
  return stepAt(plan, { version: 1, index: ((hour % plan.steps.length) + plan.steps.length) % plan.steps.length });
}

export function buildDiscoveryUrl(source, { query, limit, page = 1, dateEnd = null } = {}) {
  const q = encodeURIComponent(query);
  if (source === 'openverse') {
    const pageParam = page > 1 ? `&page=${page}` : '';
    return `https://api.openverse.org/v1/images/?q=${q}&page_size=${limit}${pageParam}`;
  }
  if (source === 'loc') {
    if (!locDiscoveryEnabled()) throw new Error(LOC_OFF_MESSAGE);
    const year = dateEnd ? dateEnd.slice(0, 4) : '';
    const dates = year ? `&dates=1903/${year}` : '';
    const sp = page > 1 ? `&sp=${page}` : '';
    return `https://www.loc.gov/photos/?q=${q}&fo=json&c=${limit}${dates}${sp}`;
  }
  if (source === 'wikimedia') {
    const offset = page > 1 ? `&sroffset=${(page - 1) * limit}` : '';
    return `https://commons.wikimedia.org/w/api.php?action=query&list=search&srsearch=${q}&srnamespace=6&srlimit=${limit}&format=json&origin=*${offset}`;
  }
  throw new Error(`No discovery URL for source ${source}`);
}
