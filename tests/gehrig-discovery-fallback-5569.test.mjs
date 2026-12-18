import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { APPROVED_FALLBACK_SOURCES, runDiscovery } from '../scripts/content-pipeline/collect-gehrig-external-sources.mjs';
import {
  attemptsFromSearchRuns,
  coveredByFallback,
  decideOutage,
  formatSourceHealthTable,
  offenderIssueTitle,
  summarizeSourceHealth,
} from '../scripts/ci/gehrig_discovery_summary.mjs';

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}
const openverseHit = () => jsonResponse(200, { results: [{ id: 'ov-5569', title: 'Lou Gehrig fallback', license: 'cc0', provider: 'test' }] });
const wikimediaEmpty = () => jsonResponse(200, { query: { search: [] } });

describe('hourly discovery falls back to an approved source (#5569)', () => {
  let outDir;
  beforeEach(() => {
    for (const name of ['DISCOVERY_RETRY_BASE_DELAY_MS', 'DISCOVERY_LOC_INTERVAL_MS', 'DISCOVERY_WIKIMEDIA_INTERVAL_MS', 'DISCOVERY_LOC_RETRY_BASE_DELAY_MS', 'DISCOVERY_QUERY_PAUSE_MS']) {
      process.env[name] = '0';
    }
    process.env.DISCOVERY_ENABLE_LOC = 'true'; // #6081: loc.gov is opt-in
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gehrig-fallback-'));
  });
  afterEach(() => {
    for (const name of ['DISCOVERY_RETRY_BASE_DELAY_MS', 'DISCOVERY_LOC_INTERVAL_MS', 'DISCOVERY_WIKIMEDIA_INTERVAL_MS', 'DISCOVERY_LOC_RETRY_BASE_DELAY_MS', 'DISCOVERY_QUERY_PAUSE_MS', 'DISCOVERY_ENABLE_LOC']) {
      delete process.env[name];
    }
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  const run = (fetchImpl, extra = {}) =>
    runDiscovery(
      { query: 'Lou Gehrig 1923', sources: ['loc'], limit: 10, page: 1, dateEnd: null, fallbackSources: ['loc', 'wikimedia', 'openverse'], out: path.join(outDir, 'c.json'), ...extra },
      fetchImpl,
    );

  it('only approves loc, wikimedia and openverse', () => {
    expect(APPROVED_FALLBACK_SOURCES).toEqual(['loc', 'wikimedia', 'openverse']);
  });

  it('draws the next approved source when the planned one is down, and imports its candidate', async () => {
    const seen = [];
    const result = await run(async (url) => {
      const href = String(url);
      seen.push(href);
      if (href.includes('loc.gov')) return jsonResponse(503, {});
      if (href.includes('commons.wikimedia.org')) return wikimediaEmpty();
      if (href.includes('api.openverse.org')) return openverseHit();
      throw new Error(`unexpected url ${href}`);
    });
    expect(result.candidates.map((c) => c.source_name)).toEqual(['Openverse']);
    const statuses = result.searchRuns.map((r) => [r.source_domain, r.status]);
    expect(statuses[0]).toEqual(['loc.gov', 'source_error']);
    expect(result.searchRuns.at(-1).filters).toContain('fallback_for');
    expect(coveredByFallback(result.searchRuns)).toBe(true);
    // The planned source is not asked again.
    expect(seen.filter((h) => h.includes('loc.gov')).length).toBe(3);
  });

  it('stops at the first fallback that brings something in', async () => {
    const seen = [];
    await run(async (url) => {
      const href = String(url);
      seen.push(href);
      if (href.includes('loc.gov')) return jsonResponse(503, {});
      if (href.includes('commons.wikimedia.org')) return jsonResponse(200, { query: { search: [] } });
      if (href.includes('api.openverse.org')) return openverseHit();
      throw new Error(`unexpected url ${href}`);
    }, { fallbackSources: ['openverse', 'wikimedia'] });
    expect(seen.some((h) => h.includes('commons.wikimedia.org'))).toBe(false);
  });

  it('does nothing extra when the planned source delivers', async () => {
    const result = await run(async (url) => {
      if (String(url).includes('api.openverse.org')) return openverseHit();
      throw new Error('no other source should be asked');
    }, { sources: ['openverse'] });
    expect(result.searchRuns).toHaveLength(1);
    expect(coveredByFallback(result.searchRuns)).toBe(false);
  });

  it('is not covered when every approved source is down', async () => {
    const result = await run(async () => jsonResponse(503, {}));
    expect(result.candidates).toHaveLength(0);
    expect(coveredByFallback(result.searchRuns)).toBe(false);
    expect(decideOutage({ sourceErrorCount: 3, consecutivePriorFailures: 0, hourly: true, coveredByFallback: false })).toBe('fail');
    expect(decideOutage({ sourceErrorCount: 3, consecutivePriorFailures: 2, hourly: true, coveredByFallback: false })).toBe('halt');
  });

  it('stays green for a covered outage, and weekly/manual behaviour is unchanged', () => {
    expect(decideOutage({ sourceErrorCount: 1, consecutivePriorFailures: 2, hourly: true, coveredByFallback: true })).toBe('covered');
    expect(decideOutage({ sourceErrorCount: 1, consecutivePriorFailures: 0, hourly: false })).toBe('fail');
    expect(decideOutage({ sourceErrorCount: 0, consecutivePriorFailures: 0, hourly: true })).toBe('pass');
  });
});

describe('source health and repeat offenders (#5569)', () => {
  const att = (source, ...statuses) => statuses.map((status) => ({ source, status }));

  it('flags 3 failures in a row', () => {
    const rows = summarizeSourceHealth(att('loc.gov', 'source_error', 'rate_limited', 'source_error', 'completed'));
    expect(rows[0]).toMatchObject({ source: 'loc.gov', streak: 3, repeatOffender: true });
  });

  it('flags 30% over at least 10 attempts even without a streak', () => {
    const rows = summarizeSourceHealth(att('loc.gov', 'source_error', 'completed', 'source_error', 'completed', 'source_error', 'completed', 'completed', 'completed', 'completed', 'completed'));
    expect(rows[0]).toMatchObject({ attempts: 10, failures: 3, streak: 1, repeatOffender: true });
  });

  it('does not flag a source with too little history or a low rate', () => {
    expect(summarizeSourceHealth(att('openverse.org', 'source_error', 'completed', 'source_error'))[0].repeatOffender).toBe(false);
    expect(summarizeSourceHealth(att('wikimedia.org', 'source_error', ...Array(12).fill('completed')))[0].repeatOffender).toBe(false);
  });

  it('counts a fallback attempt as an attempt of that source', () => {
    const attempts = attemptsFromSearchRuns([
      { source_domain: 'loc.gov', status: 'source_error' },
      { source_domain: 'openverse.org', status: 'completed', filters: '{"fallback_for":"loc"}' },
    ]);
    expect(summarizeSourceHealth(attempts).map((r) => [r.source, r.attempts])).toEqual([['loc.gov', 1], ['openverse.org', 1]]);
  });

  it('renders a table and a stable Issue title', () => {
    const table = formatSourceHealthTable(summarizeSourceHealth(att('loc.gov', 'source_error', 'source_error', 'source_error')));
    expect(table).toContain('REPEAT OFFENDER');
    expect(offenderIssueTitle('loc.gov')).toContain('Gehrig discovery source loc.gov keeps failing');
  });
});
