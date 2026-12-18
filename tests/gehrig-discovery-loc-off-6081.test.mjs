import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_SOURCES, runDiscovery } from '../scripts/content-pipeline/collect-gehrig-external-sources.mjs';
import { LOC_SOURCES, buildDiscoveryUrl, loadQueryPlan, locDiscoveryEnabled, stepForHour } from '../scripts/content-pipeline/discovery-query-plan.mjs';
import { attemptsFromSearchRuns, summarizeSourceHealth } from '../scripts/ci/gehrig_discovery_summary.mjs';

const ENV = ['DISCOVERY_RETRY_BASE_DELAY_MS', 'DISCOVERY_LOC_INTERVAL_MS', 'DISCOVERY_WIKIMEDIA_INTERVAL_MS', 'DISCOVERY_LOC_RETRY_BASE_DELAY_MS', 'DISCOVERY_QUERY_PAUSE_MS'];

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// Answers Openverse and Wikimedia; any loc.gov request is recorded and refused.
function fakeFetch(locRequests) {
  return async (url) => {
    const href = String(url);
    if (href.includes('loc.gov')) {
      locRequests.push(href);
      return jsonResponse(503, {});
    }
    if (href.includes('api.openverse.org')) return jsonResponse(200, { results: [{ id: 'ov-6081', title: 'Lou Gehrig 6081', license: 'cc0', provider: 'test' }] });
    if (href.includes('commons.wikimedia.org')) return jsonResponse(200, { query: { search: [] } });
    throw new Error(`unexpected url ${href}`);
  };
}

describe('loc.gov is off for Gehrig discovery by default (#6081)', () => {
  let outDir;
  beforeEach(() => {
    for (const name of ENV) process.env[name] = '0';
    delete process.env.DISCOVERY_ENABLE_LOC;
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gehrig-loc-off-'));
  });
  afterEach(() => {
    for (const name of [...ENV, 'DISCOVERY_ENABLE_LOC']) delete process.env[name];
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  const run = (options, locRequests) =>
    runDiscovery({ query: 'Lou Gehrig', limit: 10, page: 1, dateEnd: null, fallbackSources: [], out: path.join(outDir, 'c.json'), ...options }, fakeFetch(locRequests));

  it('needs DISCOVERY_ENABLE_LOC=true to turn loc.gov on', () => {
    expect(locDiscoveryEnabled({})).toBe(false);
    expect(locDiscoveryEnabled({ DISCOVERY_ENABLE_LOC: '1' })).toBe(false);
    expect(locDiscoveryEnabled({ DISCOVERY_ENABLE_LOC: 'true' })).toBe(true);
    expect(LOC_SOURCES).toEqual(['loc', 'chroniclingamerica']);
  });

  it('leaves loc.gov out of the default sources and the query plan', () => {
    expect(DEFAULT_SOURCES).not.toContain('loc');
    expect(DEFAULT_SOURCES).not.toContain('chroniclingamerica');
    const plan = loadQueryPlan();
    expect(plan.steps.some((step) => LOC_SOURCES.includes(step.source))).toBe(false);
    for (let hour = 0; hour < plan.steps.length; hour += 1) {
      expect(LOC_SOURCES).not.toContain(stepForHour(plan, new Date(hour * 3_600_000)).source);
    }
    expect(() => buildDiscoveryUrl('loc', { query: 'Lou Gehrig', limit: 10 })).toThrow(/#6081/);
  });

  it('keeps the loc.gov steps behind the opt-in', () => {
    const plan = loadQueryPlan(undefined, { includeLoc: true });
    expect(plan.steps.filter((step) => step.source === 'loc').length).toBeGreaterThan(0);
    expect(plan.steps.filter((step) => step.source === 'chroniclingamerica').length).toBeGreaterThan(0);
  });

  it('sends no loc.gov request for the scheduled sources, and records no loc.gov search run', async () => {
    const locRequests = [];
    const result = await run({ sources: ['loc', 'wikimedia', 'openverse'], fallbackSources: ['loc', 'wikimedia', 'openverse'] }, locRequests);
    expect(locRequests).toEqual([]);
    expect(result.searchRuns.map((r) => r.source_domain)).toEqual(['commons.wikimedia.org', 'openverse.org']);
    expect(result.candidates.map((c) => c.source_name)).toEqual(['Openverse']);
    const health = summarizeSourceHealth(attemptsFromSearchRuns(result.searchRuns));
    expect(health.some((row) => row.source === 'loc.gov')).toBe(false);
  });

  it('falls back past a loc or chroniclingamerica hourly step without asking loc.gov', async () => {
    for (const planned of LOC_SOURCES) {
      const locRequests = [];
      const result = await run({ sources: [planned], fallbackSources: ['loc', 'wikimedia', 'openverse'] }, locRequests);
      expect(locRequests).toEqual([]);
      expect(result.searchRuns.every((r) => r.source_domain !== 'loc.gov')).toBe(true);
      expect(result.searchRuns.at(-1).filters).toContain(`"fallback_for":"${planned}"`);
      expect(result.candidates.map((c) => c.source_name)).toEqual(['Openverse']);
    }
  });

  it('asks loc.gov again only when DISCOVERY_ENABLE_LOC=true', async () => {
    process.env.DISCOVERY_ENABLE_LOC = 'true';
    const locRequests = [];
    const result = await run({ sources: ['loc'] }, locRequests);
    expect(locRequests.length).toBeGreaterThan(0);
    expect(result.searchRuns[0].source_domain).toBe('loc.gov');
  });
});
