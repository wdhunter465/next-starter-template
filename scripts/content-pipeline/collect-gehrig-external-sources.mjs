#!/usr/bin/env node
/**
 * Collect Lou Gehrig content candidates from the #3551-approved discovery
 * sources (Openverse, Library of Congress, Wikimedia Commons) and write a
 * CandidateRegistry JSON file matching functions/_lib/content-pipeline-candidate-import.ts
 * AND data/research/lou-gehrig-content-candidates.schema.json (the two must
 * agree; the schema file is stricter in places -- e.g. source_metadata is
 * additionalProperties:false with exactly {source_record_id, date_accessed,
 * source_citation}, optional string fields must be omitted rather than
 * null, and tag arrays require uniqueItems).
 *
 * NOT RUN AGAINST LIVE APIS in the session that wrote this file — this
 * environment's network egress policy blocks api.openverse.org, www.loc.gov,
 * and commons.wikimedia.org outright (confirmed via both curl and WebFetch).
 * Verify each source's actual response shape against the mapping functions
 * below on first real run and adjust if it differs from what's coded here.
 *
 * U.S. Copyright Office is intentionally excluded from this adapter — #3552
 * treats it as verification-only, human-run research, not an automated
 * discovery source.
 *
 * Metadata only. Never downloads or stores media bytes. review_status stays
 * 'pending_review' and publication_status stays 'not_ready' for every
 * candidate — this script never decides a rights CONCLUSION (a human-only
 * act, per #3551's core safety rule; only the admin rights-evidence API or
 * content-pipeline-batch-rights-approval.ts may ever record one).
 *
 * #4405 (automation-first): this is discovery, not a rights decision LGFC is
 * making -- it records what each source's own structured license field
 * already asserts about itself (Openverse and Wikimedia Commons only; LOC's
 * rights_advisory and DPLA's rightsCategory are free text / aggregator-
 * relayed, not a reliable machine-readable signal to key off). See
 * classifyLicenseRights below:
 *   - an unambiguous CC0/Public Domain Mark auto-records rights_status
 *     'public_domain_candidate' and a rights_evidence conclusion of
 *     'public_domain_confirmed' -- usable immediately, no separate step.
 *   - CC-BY/CC-BY-SA (attribution required, otherwise unrestricted) auto-
 *     records rights_status 'permission_granted' and a conclusion of
 *     'permission_granted' -- the license itself is the creator's standing
 *     permission -- with the source's attribution text carried through as
 *     credit_line so the requirement isn't lost.
 *   - anything restrictive (CC-BY-NC/-ND), free text, or absent gets no
 *     conclusion and stays rights_status 'unknown', surfacing instead on the
 *     owner-contact worklist (functions/_lib/rights-evidence-repository.ts's
 *     listOwnerContactWorklist) for a human to request permission.
 * Every source's raw license/rights text is captured as a structured
 * `rights_evidence` object either way, so this is fully queryable instead of
 * only free-text provenance_notes.
 *
 * Bounded retry with exponential backoff (functions/_lib/bounded-retry.ts)
 * is now in effect on every source fetch: a transient failure (network
 * error, HTTP 429, or HTTP 5xx) is retried up to 3 attempts before a search
 * run is classified source_error/rate_limited, per #3551's "source failed
 * after bounded retries" contract. Other 4xx responses fail fast without
 * retrying, since retrying a malformed request cannot succeed.
 *
 * Usage:
 *   node --experimental-strip-types scripts/content-pipeline/collect-gehrig-external-sources.mjs \
 *     [--query "Lou Gehrig"] [--sources openverse,wikimedia] [--limit 20] \
 *     [--out data/research/lou-gehrig-content-candidates-external-discovery.json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { determineSearchRunTerminalStatus } from '../../functions/_lib/content-search-run-outcome.ts';
import { extractPeopleTags, extractDateOrPeriod } from '../../functions/_lib/content-pipeline-discovery-text-signals.ts';
import { withBoundedRetry } from '../../functions/_lib/bounded-retry.ts';
import { buildDplaSearchUrl, mapDplaDocToCandidateFields, requireDplaApiKey } from '../../functions/_lib/content-pipeline-dpla-adapter.ts';
import { fetchInternetArchiveDocs, mapInternetArchiveDocToCandidateFields } from '../../functions/_lib/content-pipeline-internet-archive-adapter.ts';
import { fetchChroniclingAmericaItems, mapChroniclingAmericaItemToCandidateFields } from '../../functions/_lib/content-pipeline-chronicling-america-adapter.ts';
import { fetchNaraCatalogHits, mapNaraHitToCandidateFields } from '../../functions/_lib/content-pipeline-nara-catalog-adapter.ts';
import { fetchEuropeanaItems, mapEuropeanaItemToCandidateFields } from '../../functions/_lib/content-pipeline-europeana-adapter.ts';
import { fetchSmithsonianRows, mapSmithsonianRowToCandidateFields } from '../../functions/_lib/content-pipeline-smithsonian-adapter.ts';
import { fetchWikidataSearchHits, mapWikidataSearchHitToCandidateFields } from '../../functions/_lib/content-pipeline-wikidata-adapter.ts';
import { fetchHathiTrustQueryResult } from '../../functions/_lib/content-pipeline-hathitrust-adapter.ts';
import { fetchMetMuseumCandidatesForQuery } from '../../functions/_lib/content-pipeline-metmuseum-adapter.ts';
import { fetchCrossrefCandidatesForQuery } from '../../functions/_lib/content-pipeline-crossref-adapter.ts';
import {
  fetchDigitalCommonwealthItems,
  mapDigitalCommonwealthItemToCandidateFields,
} from '../../functions/_lib/content-pipeline-digitalcommonwealth-adapter.ts';
import { fetchRetrosheetSeasonCandidates } from '../../functions/_lib/content-pipeline-retrosheet-adapter.ts';
import { normalizeSourceUrl } from '../../functions/_lib/content-pipeline-url-normalize.ts';
import { LOC_OFF_MESSAGE, LOC_SOURCES, buildDiscoveryUrl, locDiscoveryEnabled } from './discovery-query-plan.mjs';
import {
  LOUGEHRIG_ORIGIN,
  LOUGEHRIG_REST,
  LOUGEHRIG_SOURCE_NAME,
  buildLougehrigCandidateFields,
} from './lougehrig-collector-lib.mjs';
import { withOriginTerms } from './discovery-evidence-terms.mjs';
import { applyCopyQuality, loadCopyQualityLists } from './gehrig-copy-quality.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../..');

// Matches the #3551 six-source allowlist rows seeded by migration 0055.
const SOURCE_DOMAINS = {
  openverse: 'openverse.org',
  loc: 'loc.gov',
  wikimedia: 'commons.wikimedia.org',
  commonscat: 'commons.wikimedia.org',
  dpla: 'dp.la',
  internetarchive: 'archive.org',
  chroniclingamerica: 'loc.gov',
  nara: 'catalog.archives.gov',
  europeana: 'europeana.eu',
  smithsonian: 'si.edu',
  lougehrig: 'lougehrig.com',
  wikidata: 'wikidata.org',
  hathitrust: 'hathitrust.org',
  metmuseum: 'metmuseum.org',
  digitalcommonwealth: 'digitalcommonwealth.org',
  retrosheet: 'retrosheet.org',
  crossref: 'crossref.org',
};

const DEFAULT_QUERY = 'Lou Gehrig';
// DPLA is #3551's Tier 2 ("secondary discovery, uncertain density") source
// and, unlike the three keyless Tier 1/aggregator sources below, requires a
// registered DPLA_API_KEY. It's included in the default run only when that
// key is actually configured, so the script stays runnable without secrets
// but doesn't require operators to remember --sources dpla once a key
// exists. Force it off explicitly with --sources openverse,wikimedia.
// #6081: loc.gov is off; `loc` left the default set and is dropped from any run unless DISCOVERY_ENABLE_LOC=true.
export const DEFAULT_SOURCES = [
  'openverse',
  'wikimedia',
  ...((process.env.DPLA_API_KEY ?? '').trim() ? ['dpla'] : []),
];
const DEFAULT_LIMIT = 20;
const DEFAULT_OUT = 'data/research/lou-gehrig-content-candidates-external-discovery.json';
const SEED_FILE = 'data/research/lou-gehrig-content-candidates.json';
const RESEARCH_DIR = 'data/research';
// #5569: the pre-approved fallback list. These are the three #3551 automated sources that need no key.
// A source that needs a key or is opt-in is never a fallback; adding one is a Product Authority decision.
export const APPROVED_FALLBACK_SOURCES = ['loc', 'wikimedia', 'openverse'];
const KNOWN_SOURCES = ['openverse', 'loc', 'wikimedia', 'commonscat', 'dpla', 'internetarchive', 'chroniclingamerica', 'nara', 'europeana', 'smithsonian', 'lougehrig', 'wikidata', 'hathitrust', 'digitalcommonwealth', 'metmuseum', 'retrosheet', 'crossref'];

function printUsage() {
  console.log(
    'Usage: node --experimental-strip-types scripts/content-pipeline/collect-gehrig-external-sources.mjs [--query "Lou Gehrig"] [--sources openverse,loc,wikimedia,commonscat,dpla,internetarchive,chroniclingamerica,nara,europeana,smithsonian,wikidata,hathitrust,digitalcommonwealth,metmuseum,retrosheet,crossref] [--limit 20] [--out <file>]',
  );
  console.log('  DPLA requires the DPLA_API_KEY environment variable; it is included by default only when that key is set.');
  console.log('  loc.gov is off (loc, chroniclingamerica): they are skipped, even when named, unless DISCOVERY_ENABLE_LOC=true. #6081');
  console.log('  Internet Archive is opt-in (--sources internetarchive). It is not in the default set. #4789');
  console.log('  Chronicling America is opt-in (--sources chroniclingamerica). It is not in the default set. #4788');
  console.log('  National Archives Catalog is opt-in (--sources nara) and sends no request without NARA_CATALOG_API_KEY. #4846');
  console.log('  Europeana is opt-in (--sources europeana), limited to 1931 and 1934, and sends no request without EUROPEANA_PROJECT_API_KEY. #4847');
  console.log('  Smithsonian is opt-in (--sources smithsonian) and sends no request without SMITHSONIAN_API_KEY. #4848');
  console.log('  Wikidata is opt-in (--sources wikidata). Keyless MediaWiki API. Not in the hourly default. #5853');
  console.log('  HathiTrust is opt-in (--sources hathitrust). Keyless Brief API via Wikidata OCLC (P243). Not in the hourly default. #5853');
  console.log('  Digital Commonwealth is opt-in (--sources digitalcommonwealth). Keyless Blacklight /search.json. Not in the hourly default. #5853');
  console.log('  Met Museum is opt-in (--sources metmuseum). Keyless Collection API v1.1 search. Not in the hourly default. #5853/#5955');
  console.log('  Retrosheet is opt-in (--sources retrosheet). Keyless /events zips + notice.txt; never /boxesetc or /gamelogs. Not in the hourly default. #5853');
  console.log('  Crossref is opt-in (--sources crossref). Keyless Works REST API. Not in the hourly default. #5853');
}

function readFlagValue(argv, index, flagName) {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`Missing value for ${flagName}`);
  }
  return value;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Splits a `--query` value into separate search queries (#4890). Several queries are separated by `|`;
 * blanks are dropped and repeats (ignoring case) run once, in the order given. An empty value gives no queries.
 */
export function splitQueries(raw) {
  const seen = new Set();
  const queries = [];
  for (const part of String(raw ?? '').split('|')) {
    const query = part.trim();
    const key = query.toLowerCase();
    if (!query || seen.has(key)) continue;
    seen.add(key);
    queries.push(query);
  }
  return queries;
}

function parseArgs(argv) {
  const options = {
    query: DEFAULT_QUERY,
    sources: DEFAULT_SOURCES,
    limit: DEFAULT_LIMIT,
    page: 1,
    dateEnd: null,
    fallbackSources: [],
    out: DEFAULT_OUT,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--query') {
      options.query = readFlagValue(argv, i, '--query');
      i += 1;
    } else if (arg === '--sources') {
      const raw = readFlagValue(argv, i, '--sources');
      i += 1;
      const sources = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
      const unknown = sources.filter((s) => !KNOWN_SOURCES.includes(s));
      if (sources.length === 0) {
        throw new Error('--sources must list at least one source');
      }
      if (unknown.length > 0) {
        throw new Error(`Unknown source(s): ${unknown.join(', ')} (expected one or more of ${KNOWN_SOURCES.join(', ')})`);
      }
      options.sources = sources;
    } else if (arg === '--limit') {
      const raw = readFlagValue(argv, i, '--limit');
      i += 1;
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`--limit must be a positive integer, got: ${raw}`);
      }
      options.limit = parsed;
    } else if (arg === '--page') {
      const raw = readFlagValue(argv, i, '--page');
      i += 1;
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`--page must be a positive integer, got: ${raw}`);
      options.page = parsed;
    } else if (arg === '--date-end') {
      const raw = readFlagValue(argv, i, '--date-end');
      i += 1;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error(`--date-end must be YYYY-MM-DD, got: ${raw}`);
      options.dateEnd = raw;
    } else if (arg === '--fallback-sources') {
      const raw = readFlagValue(argv, i, '--fallback-sources');
      i += 1;
      const fallbackSources = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
      const notApproved = fallbackSources.filter((s) => !APPROVED_FALLBACK_SOURCES.includes(s));
      if (notApproved.length > 0) {
        throw new Error(`--fallback-sources only accepts the approved sources (${APPROVED_FALLBACK_SOURCES.join(', ')}), got: ${notApproved.join(', ')}`);
      }
      options.fallbackSources = fallbackSources;
    } else if (arg === '--out') {
      options.out = readFlagValue(argv, i, '--out');
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      printUsage();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

/** Reads the existing seed file (if present) to find the next free candidate_id sequence number, so this script never collides with fixture data. */
function nextCandidateSequence() {
  const seedPath = path.join(repoRoot, SEED_FILE);
  let maxSeq = 0;
  if (fs.existsSync(seedPath)) {
    try {
      const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
      for (const candidate of seed.candidates ?? []) {
        const match = /^lgfc-gehrig-\d{4}-(\d+)$/.exec(candidate.candidate_id ?? '');
        if (match) {
          maxSeq = Math.max(maxSeq, Number(match[1]));
        }
      }
    } catch {
      // Seed file unreadable/malformed — start from a high floor to avoid collision risk.
      maxSeq = 500;
    }
  }
  return Math.max(maxSeq, 500); // floor well above known fixture IDs (001-0xx)
}

// Candidate ids restarted at the seed-file maximum (501) on every run, so a
// later run's new candidates reused the ids of rows already in D1. The import
// upserts on candidate_id, so a reused id overwrites the earlier row instead of
// adding one (#4841). Each run now starts at its own unix-seconds range
// (seconds * 1000), which stays unique across runs and still matches
// lgfc-gehrig-YYYY-NNN+.
export function runSequenceBase(now = Date.now()) {
  return Math.floor(now / 1000) * 1000;
}

export function makeCandidateIdFactory(now = Date.now()) {
  let seq = Math.max(nextCandidateSequence(), runSequenceBase(now));
  const year = new Date(now).getUTCFullYear();
  return () => {
    seq += 1;
    return `lgfc-gehrig-${year}-${String(seq).padStart(3, '0')}`;
  };
}

// Carries the raw HTTP status so isRetryable below can classify it without
// parsing the error message string.
class HttpStatusError extends Error {
  // `detail` (#5093) is what the server said about the refusal: its Retry-After header and the start of its
  // response body, on one line. It is added to the message so a run log states the reason for an HTTP 429.
  constructor(url, status, retryAfterMs = null, detail = '') {
    super(`${url} -> HTTP ${status}${detail ? ` (${detail})` : ''}`);
    this.name = 'HttpStatusError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** One-line description of a refusal: the Retry-After header (if sent) and up to 200 characters of the body. */
export function describeRefusal(retryAfterHeader, bodyText) {
  const parts = [];
  if (retryAfterHeader !== null && retryAfterHeader !== undefined && String(retryAfterHeader).trim() !== '') {
    parts.push(`Retry-After: ${String(retryAfterHeader).trim()}`);
  }
  const body = String(bodyText ?? '').replace(/\s+/g, ' ').trim();
  if (body) parts.push(`body: ${body.length > 200 ? `${body.slice(0, 200)}...` : body}`);
  return parts.join('; ');
}

// #5082: raised, without any network call, for a host family that already refused us (HTTP 429 after
// its last attempt) earlier in this run. Never retried: asking again only extends a block.
class HostRefusedError extends Error {
  constructor(url) {
    super(`${url} -> HTTP 429 (not sent: this host refused earlier requests in this run)`);
    this.name = 'HostRefusedError';
    this.status = 429;
  }
}

/** Milliseconds a Retry-After header asks us to wait (seconds or an HTTP date), or null. */
export function parseRetryAfterMs(value, now = Date.now()) {
  if (value === null || value === undefined || value === '') return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const at = Date.parse(String(value));
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

function retryDelayMs() {
  const parsed = Number(process.env.DISCOVERY_RETRY_BASE_DELAY_MS ?? 500);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 500;
}

// #5074: loc.gov, chroniclingamerica.loc.gov and Wikimedia answer HTTP 429 when requests arrive close
// together (seen 2026-11-02: the second Library of Congress query of a run and every Chronicling America
// query; 2026-11-04: the last three of eight Commons queries). During a discovery run each request to the
// same host family waits for a minimum gap since the previous one. Direct calls to a collector (the unit
// tests) are not spaced: only the run turns it on.
let hostSpacing = null;
let locRetryBaseDelayMs = null; // #5082: set only during a run
const lastRequestAtByHost = new Map();
const refusedHostFamilies = new Set();

/** The host family a URL belongs to for spacing, or null when it needs no spacing. */
export function spacingKeyFor(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'loc.gov' || host.endsWith('.loc.gov')) return 'loc.gov';
    if (host === 'wikimedia.org' || host.endsWith('.wikimedia.org')) return 'wikimedia.org';
    // Digital Commonwealth robots.txt Crawl-Delay: 5 (#5853).
    if (host === 'digitalcommonwealth.org' || host.endsWith('.digitalcommonwealth.org')) {
      return 'digitalcommonwealth.org';
    }
    // Retrosheet: polite gap before notice.txt /events requests (#5853).
    if (host === 'retrosheet.org' || host.endsWith('.retrosheet.org')) {
      return 'retrosheet.org';
    }
    return null;
  } catch {
    return null;
  }
}

/** How long to wait before a request so it is at least `intervalMs` after the previous one for that host. */
export function waitBeforeRequestMs(lastAt, now, intervalMs) {
  if (lastAt === undefined || !Number.isFinite(intervalMs) || intervalMs <= 0) return 0;
  return Math.max(0, lastAt + intervalMs - now);
}

async function spaceRequest(url) {
  if (!hostSpacing) return;
  const key = spacingKeyFor(url);
  if (!key) return;
  if (refusedHostFamilies.has(key)) throw new HostRefusedError(url);
  const wait = waitBeforeRequestMs(lastRequestAtByHost.get(key), Date.now(), hostSpacing[key] ?? 0);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastRequestAtByHost.set(key, Date.now());
}

async function fetchJson(url, headers = {}) {
  const familyKey = hostSpacing ? spacingKeyFor(url) : null;
  // #5082: the Library of Congress asks callers to back off after HTTP 429, so its retries wait 20 s, then 40 s,
  // or the server's own Retry-After if that is longer (capped at two minutes).
  const baseDelayMs = familyKey === 'loc.gov' && locRetryBaseDelayMs !== null ? locRetryBaseDelayMs : retryDelayMs();
  const timeoutMs = Number(process.env.DISCOVERY_FETCH_TIMEOUT_MS ?? 30000);
  let retryAfterMs = null;
  const realDelay = (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(120_000, Math.max(ms, retryAfterMs ?? 0))));
  try {
    return await withBoundedRetry(
      async () => {
        await spaceRequest(url);
        let response;
        try {
          response = await fetch(url, {
            headers: {
              'User-Agent': 'LGFC-Gehrig-Content-Discovery/1.0 (lougehrigfanclub.com; contact via site)',
              Accept: 'application/json',
              ...headers,
            },
            signal: AbortSignal.timeout(Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 30000),
          });
        } catch (error) {
          retryAfterMs = null;
          throw error;
        }
        if (!response.ok) {
          const retryAfterHeader = response.headers?.get?.('retry-after') ?? null;
          let bodyText = '';
          try {
            bodyText = typeof response.text === 'function' ? await response.text() : '';
          } catch {
            bodyText = '';
          }
          const error = new HttpStatusError(url, response.status, parseRetryAfterMs(retryAfterHeader), describeRefusal(retryAfterHeader, bodyText));
          retryAfterMs = error.retryAfterMs;
          throw error;
        }
        return response.json();
      },
      {
        baseDelayMs,
        delay: baseDelayMs === 0 ? async () => {} : realDelay,
        isRetryable: (error) => {
          if (error instanceof HostRefusedError) return false;
          if (error instanceof HttpStatusError) {
            // 429 (rate limited) and 5xx (server-side) are transient --
            // worth retrying. Other 4xx responses (bad request, not found,
            // etc.) mean the request itself is wrong and retrying cannot help.
            return error.status === 429 || error.status >= 500;
          }
          // A thrown fetch (network/DNS/TLS/timeout) is always transient.
          return true;
        },
      },
    );
  } catch (error) {
    // #5082: a Library of Congress host that still answers 429 after its last attempt gets no more requests this run.
    if (familyKey && error instanceof HttpStatusError && error.status === 429) refusedHostFamilies.add(familyKey);
    throw error;
  }
}

function todayDateOnly() {
  return new Date().toISOString().slice(0, 10); // schema requires format:"date" (YYYY-MM-DD), not date-time
}

function firstScalar(value) {
  if (Array.isArray(value)) {
    const hit = value.find((item) => item != null && String(item).trim() !== '');
    return hit == null ? '' : String(hit);
  }
  if (value == null) return '';
  return String(value);
}

function absoluteHttpUrl(url) {
  const raw = firstScalar(url).trim();
  if (!raw) return undefined;
  if (raw.startsWith('//')) return `https:${raw}`;
  return raw;
}

/**
 * Builds a schema-valid candidate. Optional string fields (source_url,
 * source_owner, source_domain, date_or_period, credit_line) are omitted
 * entirely when absent -- the schema types them as plain "string" with no
 * null option, so writing null fails validation. source_metadata is
 * constrained to exactly {source_record_id, date_accessed, source_citation};
 * anything richer (license text, uploader, rights advisory, etc.) goes into
 * provenance_notes instead, which is unrestricted free text.
 *
 * peopleTags/creditLine/dateOrPeriod may be derived from best-effort text
 * matching (see extractPeopleTags/extractDateOrPeriod below) -- these are
 * metadata-quality signals for a human reviewer, never a rights or identity
 * determination. A wrong or missing tag here is a data-quality issue to
 * correct in review, not a safety issue.
 */
// #4405: automation-first classification. A "candidate" rights_status is
// explicitly NOT an approval -- review_status/publication_status stay
// pending/not_ready regardless, and actual media (B2 storage) still requires
// a human-recorded rights_evidence conclusion (see functions/api/admin/
// content-pipeline/ingest.ts). It's the machine-readable, unambiguous
// public-domain/CC0 signals only (Openverse and Wikimedia Commons license
// fields are structured; LOC's rights_advisory and DPLA's rightsCategory are
// free text / aggregator-relayed and stay 'unknown' -- see their collectors'
// own comments on why those two are not reliable enough to auto-classify).
const PUBLIC_DOMAIN_LICENSE_PATTERN = /^(cc0|pdm|public[\s-]?domain)/i;
// Attribution-only licenses (no non-commercial/no-derivative restriction) --
// the license itself is the creator's standing permission to use, provided
// credit is given. CC-BY-NC/-ND/-NC-SA/-NC-ND deliberately do NOT match:
// those carry real usage restrictions that "free to use on a public website"
// cannot assume away.
const ATTRIBUTION_ONLY_LICENSE_PATTERN = /^cc[\s-]?by(-sa)?([\s-]?4\.0)?$/i;

// #4405: classifies a source's own structured license code into what it
// already asserts about itself -- this is discovery, not a rights decision
// LGFC is making (see collect-gehrig-external-sources.mjs header). Returns
// no conclusion at all for anything restrictive, free-text, or absent; those
// candidates keep rights_status 'unknown' and surface on the owner-contact
// worklist for a permission request instead.
function classifyLicenseRights(licenseCode) {
  const normalized = String(licenseCode ?? '').trim();
  if (PUBLIC_DOMAIN_LICENSE_PATTERN.test(normalized)) {
    return { rightsStatus: 'public_domain_candidate', conclusion: 'public_domain_confirmed' };
  }
  if (ATTRIBUTION_ONLY_LICENSE_PATTERN.test(normalized)) {
    return { rightsStatus: 'permission_granted', conclusion: 'permission_granted' };
  }
  return { rightsStatus: 'unknown', conclusion: undefined };
}

function baseCandidate({
  id,
  title,
  sourceType,
  sourceName,
  sourceOwner,
  sourceDomain,
  sourceUrl,
  summary,
  dateOrPeriod,
  creditLine,
  peopleTags,
  provenanceNotes,
  sourceRecordId,
  sourceCitation,
  topicTags = [],
  rightsStatus = 'unknown',
  rightsEvidence,
  contentType = 'photo',
  widthPx,
  heightPx,
  fileBytes,
  fileFormat,
  originalFileUrl,
}) {
  const candidate = {
    candidate_id: id,
    input_stream: 'scheduled_discovery',
    title,
    source_name: sourceName,
    source_type: sourceType,
    content_type: contentType,
    summary,
    people_tags: peopleTags && peopleTags.length > 0 ? [...new Set(peopleTags)] : ['Lou Gehrig'],
    topic_tags: [...new Set(['baseball', ...topicTags])],
    location_tags: [],
    rights_status: rightsStatus,
    source_trust_status: 'trusted', // pre-vetted per #3551's approved allowlist; does NOT imply this item's rights are cleared
    relevance_status: 'pending',
    review_status: 'pending_review',
    publication_status: 'not_ready',
    privacy_flag: 'none',
    privacy_review_status: 'not_applicable',
    review_priority: 'normal',
    admin_notes: 'Automated discovery candidate. Rights conclusion, relevance, and publication decisions require human review per #3551 core safety rule.',
    provenance_notes: provenanceNotes,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (sourceUrl) candidate.source_url = sourceUrl;
  if (originalFileUrl) candidate.original_file_url = originalFileUrl;
  if (fileFormat) candidate.file_format = fileFormat;
  if (Number.isFinite(widthPx)) candidate.width_px = widthPx;
  if (Number.isFinite(heightPx)) candidate.height_px = heightPx;
  if (Number.isFinite(fileBytes)) candidate.file_bytes = fileBytes;
  if (sourceOwner) candidate.source_owner = sourceOwner;
  if (sourceDomain) candidate.source_domain = sourceDomain;
  if (dateOrPeriod) candidate.date_or_period = dateOrPeriod;
  if (creditLine) candidate.credit_line = creditLine;
  if (rightsEvidence) candidate.rights_evidence = withOriginTerms(rightsEvidence);

  const sourceMetadata = {};
  if (sourceRecordId) sourceMetadata.source_record_id = String(sourceRecordId);
  sourceMetadata.date_accessed = todayDateOnly();
  if (sourceCitation) sourceMetadata.source_citation = sourceCitation;
  candidate.source_metadata = sourceMetadata;

  return candidate;
}

async function collectOpenverse(query, limit, nextId, _notes, request = {}) {
  const url = buildDiscoveryUrl('openverse', { query, limit, page: request.page, dateEnd: request.dateEnd });
  const data = await fetchJson(url);
  const results = data.results ?? [];
  return results.map((item) => {
    const license = classifyLicenseRights(item.license);
    const provenanceNotes = [
      `Openverse discovery for query "${query}".`,
      `Provider: ${item.provider ?? 'unknown'}.`,
      `Creator: ${item.creator ?? 'unknown'}.`,
      `License: ${item.license ?? 'unknown'}${item.license_version ? ` ${item.license_version}` : ''}.`,
      `License URL: ${item.license_url ?? 'none'}.`,
      `Original item URL: ${item.url ?? 'none'}.`,
      `Foreign landing URL: ${item.foreign_landing_url ?? 'none'}.`,
      'Openverse’s own terms disclaim verification of individual-work licensing -- treat as a lead only, verify against the originating collection before any rights conclusion.',
    ].join(' ');

    return baseCandidate({
      id: nextId(),
      title: item.title || `Openverse image ${item.id}`,
      sourceType: 'other',
      sourceName: 'Openverse',
      // #4405: the actual creator (who you'd contact about permission) takes
      // priority over the provider/platform name -- source/provider is kept
      // only as a fallback when Openverse gives no creator at all.
      sourceOwner: item.creator || item.source || item.provider || undefined,
      sourceDomain: 'openverse.org',
      sourceUrl: item.foreign_landing_url || item.url || undefined,
      originalFileUrl: item.url || undefined,
      widthPx: Number(item.width),
      heightPx: Number(item.height),
      fileBytes: Number(item.filesize),
      fileFormat: item.filetype || undefined,
      summary: `Discovered via Openverse search for "${query}". Provider: ${item.provider ?? 'unknown'}. Treat license metadata as a lead — verify against the originating collection before any rights conclusion.`,
      provenanceNotes,
      sourceRecordId: item.id,
      sourceCitation: `Openverse (provider: ${item.provider ?? 'unknown'}), item ${item.id ?? 'unknown'}`,
      // #4405: attribution text, carried through so a CC-BY-style credit
      // requirement isn't lost once the license auto-qualifies the item.
      creditLine: item.attribution || undefined,
      rightsStatus: license.rightsStatus,
      rightsEvidence: item.license
        ? {
            evidence_type: 'openverse_license',
            evidence_text: `License: ${item.license}${item.license_version ? ` ${item.license_version}` : ''}. Openverse's own terms disclaim verification of individual-work licensing.`,
            evidence_url: item.license_url || undefined,
            conclusion: license.conclusion,
          }
        : undefined,
    });
  });
}

/** True when a loc.gov result is a picture record whose own metadata names Gehrig (#4839). */
export function isLocPhotoAboutGehrig(item) {
  const formats = JSON.stringify(item?.original_format ?? item?.format ?? '').toLowerCase();
  if (formats.includes('newspaper')) return false;
  return JSON.stringify(item ?? {}).toLowerCase().includes('gehrig');
}

async function collectLibraryOfCongress(query, limit, nextId, _notes, request = {}) {
  // #4839: the general loc.gov search is dominated by Chronicling America newspaper
  // pages (199 of 209 imported loc.gov rows, none about Gehrig). The /photos/ endpoint
  // searches the photograph, print and drawing records, and a record must name Gehrig.
  const url = buildDiscoveryUrl('loc', { query, limit, page: request.page, dateEnd: request.dateEnd });
  const data = await fetchJson(url);
  const results = (data.results ?? []).filter(isLocPhotoAboutGehrig);
  return results.map((item) => {
    const nestedItem = item.item && typeof item.item === 'object' ? item.item : {};
    const controlNumber = firstScalar(item.number_lccn) || firstScalar(item.id) || null;
    const rightsAdvisory =
      firstScalar(item.rights_advisory) ||
      firstScalar(item.rights) ||
      firstScalar(nestedItem.rights_advisory) ||
      firstScalar(nestedItem.rights) ||
      null;
    const downloadUrl =
      absoluteHttpUrl(item.resources?.[0]?.url) ||
      absoluteHttpUrl(Array.isArray(item.image_url) ? item.image_url[0] : item.image_url) ||
      null;

    const provenanceNotes = [
      `Library of Congress discovery for query "${query}".`,
      `Control number/ID: ${controlNumber ?? 'unknown'}.`,
      `Collection: ${item.partof ?? 'unknown'}.`,
      `Creator/contributor: ${item.contributor ?? 'unknown'}.`,
      `Rights advisory: ${rightsAdvisory ?? 'none provided'}.`,
      `Source page: ${absoluteHttpUrl(item.url) ?? 'none'}.`,
      `Download URL: ${downloadUrl ?? 'none'}.`,
      'A rights/advisory statement here is LOC’s own research note, not a legal clearance -- LOC generally does not own copyright in donated/acquired collection material.',
    ].join(' ');

    // #4405: the actual creator/contributor (who you'd contact about
    // permission) takes priority over "Library of Congress" itself -- LOC is
    // generally the custodian, not the rights holder, of donated/acquired
    // material. Falls back to LOC only when no contributor is given.
    const contributor = firstScalar(item.contributor);

    return baseCandidate({
      id: nextId(),
      title: item.title || 'Untitled Library of Congress item',
      sourceType: 'library',
      sourceName: 'Library of Congress',
      sourceOwner: contributor || 'Library of Congress',
      sourceDomain: 'loc.gov',
      sourceUrl: absoluteHttpUrl(item.url),
      originalFileUrl: downloadUrl || undefined,
      summary: `Discovered via loc.gov search for "${query}". A rights/advisory statement here (if present) is LOC's own research note, not a legal clearance.`,
      dateOrPeriod: Array.isArray(item.date) ? item.date[0] : item.date || undefined,
      provenanceNotes,
      sourceRecordId: controlNumber,
      sourceCitation: `Library of Congress, control/ID ${controlNumber ?? 'unknown'}`,
      // Not auto-classified to public_domain_candidate: rights_advisory is
      // free text, not a structured code like Openverse/Commons licenses,
      // and LOC's own advisory is a research note, not a legal clearance.
      rightsEvidence: rightsAdvisory
        ? {
            evidence_type: 'loc_statement',
            evidence_text: `Rights advisory: ${rightsAdvisory}. LOC generally does not own copyright in donated/acquired collection material.`,
            evidence_url: absoluteHttpUrl(item.url),
          }
        : undefined,
    });
  });
}

function stripHtml(value) {
  if (!value) return null;
  const text = String(value).replace(/<[^>]+>/g, '').trim();
  return text || null;
}

// Shared by the Commons search and the Commons category crawl (#4892): turns imageinfo pages into candidates.
function mapCommonsPages(infoPages, discoveryLabel, nextId, licenseNotesOut) {
  return infoPages.map((page) => {
    const info = page.imageinfo?.[0] ?? {};
    const meta = info.extmetadata ?? {};
    const licenseTemplate = meta.LicenseShortName?.value ?? null;
    const titleText = page.title || 'Untitled Commons file';
    const imageDescription = stripHtml(meta.ImageDescription?.value ?? null);
    const creditLine = stripHtml(meta.Credit?.value ?? null) || stripHtml(meta.Attribution?.value ?? null) || undefined;
    // #4405: the asserted creator (who you'd contact about permission) takes
    // priority; credit/attribution text is the fallback when Commons gives
    // no distinct Artist field. Both are uploader assertions, not verified
    // facts -- captured as-is, same as the rest of this collector's fields.
    const artist = stripHtml(meta.Artist?.value ?? null);
    const sourceOwner = artist || creditLine || undefined;
    const license = classifyLicenseRights(licenseTemplate);
    const dateOrPeriod =
      stripHtml(meta.DateTimeOriginal?.value ?? null) || extractDateOrPeriod(`${titleText} ${imageDescription ?? ''}`);
    const peopleTags = extractPeopleTags(`${titleText} ${imageDescription ?? ''}`);

    const provenanceNotes = [
      `${discoveryLabel}.`,
      `File page: ${info.descriptionurl ?? 'none'}.`,
      `Uploader: ${info.user ?? 'unknown'}.`,
      `Asserted creator: ${meta.Artist?.value ?? 'unknown'}.`,
      `License template: ${licenseTemplate ?? 'none'}.`,
      `License URL: ${meta.LicenseUrl?.value ?? 'none'}.`,
      `Attribution text: ${meta.Attribution?.value ?? 'none'}.`,
      `File URL: ${info.url ?? 'none'}.`,
      'License template is an uploader assertion, not a verified fact -- mislabeled licenses are a known, recurring problem on Commons. Verify before any rights conclusion.',
    ].join(' ');

    const id = nextId();

    licenseNotesOut.push({
      candidate_id: id,
      title: titleText,
      source_url: info.descriptionurl ?? null,
      license_short_name: licenseTemplate,
      license_url: meta.LicenseUrl?.value ?? null,
      usage_terms: stripHtml(meta.UsageTerms?.value ?? null),
      attribution: stripHtml(meta.Attribution?.value ?? null),
      artist: stripHtml(meta.Artist?.value ?? null),
      credit: stripHtml(meta.Credit?.value ?? null),
      restrictions: meta.Restrictions?.value ?? null,
    });

    return baseCandidate({
      id,
      title: titleText,
      sourceType: 'archive',
      sourceName: 'Wikimedia Commons',
      sourceOwner,
      sourceDomain: 'commons.wikimedia.org',
      sourceUrl: info.descriptionurl || undefined,
      originalFileUrl: info.url || undefined,
      widthPx: Number(info.width),
      heightPx: Number(info.height),
      fileBytes: Number(info.size),
      fileFormat: info.mime || undefined,
      summary: imageDescription
        ? `${imageDescription} (Wikimedia Commons caption, uploader-provided -- not independently verified.)`
        : `Discovered via ${discoveryLabel}. License template is an uploader assertion, not a verified fact.`,
      dateOrPeriod,
      creditLine,
      peopleTags,
      provenanceNotes,
      sourceRecordId: page.pageid ?? page.title,
      sourceCitation: `Wikimedia Commons, ${titleText}`,
      rightsStatus: license.rightsStatus,
      rightsEvidence: licenseTemplate
        ? {
            evidence_type: 'commons_license',
            evidence_text: `License template: ${licenseTemplate}. Uploader assertion, not a verified fact -- mislabeled licenses are a known, recurring problem on Commons.`,
            evidence_url: meta.LicenseUrl?.value || undefined,
            conclusion: license.conclusion,
            // #4405: Commons' own uploader talk page is a real, usable
            // contact avenue for a permission request -- unlike LOC/DPLA,
            // which don't expose one.
            contact_info: info.user ? `https://commons.wikimedia.org/wiki/User_talk:${encodeURIComponent(info.user)}` : undefined,
          }
        : undefined,
    });
  });
}

async function collectWikimediaCommons(query, limit, nextId, licenseNotesOut = [], request = {}) {
  const searchUrl = buildDiscoveryUrl('wikimedia', { query, limit, page: request.page, dateEnd: request.dateEnd });
  const searchData = await fetchJson(searchUrl);
  const pages = searchData.query?.search ?? [];
  if (pages.length === 0) return [];

  const titles = pages.map((p) => p.title).join('|');
  const infoUrl = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(titles)}&prop=imageinfo&iiprop=url|size|mime|user|extmetadata&format=json&origin=*`;
  const infoData = await fetchJson(infoUrl);
  const infoPages = Object.values(infoData.query?.pages ?? {});
  return mapCommonsPages(infoPages, `Wikimedia Commons discovery for query "${query}"`, nextId, licenseNotesOut);
}

// ---- Commons category crawl (#4892) --------------------------------------------------------------------
// Crawls Category:<query> and its sub-categories whose names mention Gehrig, instead of searching, because a
// Commons search for Gehrig returns mostly scanned PDFs. Only jpeg, png and tiff files at least
// COMMONS_CRAWL_MIN_LONG_SIDE_PX on the long side are kept, so unusable files never cost database writes;
// the archive step applies the exact photograph or newspaper minimum.
export const COMMONS_CRAWL_MIN_LONG_SIDE_PX = 800;
export const COMMONS_CRAWL_MAX_DEPTH = 2;
export const COMMONS_CRAWL_MAX_CATEGORIES = 30;
const COMMONS_KEEP_MIME_TYPES = ['image/jpeg', 'image/png', 'image/tiff'];

/** True for a Commons file record that is a keepable image type and large enough to be worth recording. */
export function commonsFileIsWorthRecording(info) {
  if (!info || !COMMONS_KEEP_MIME_TYPES.includes(String(info.mime ?? '').toLowerCase())) return false;
  const side = Math.max(Number(info.width) || 0, Number(info.height) || 0);
  return side >= COMMONS_CRAWL_MIN_LONG_SIDE_PX;
}

async function listCommonsCategoryMembers(categoryTitle) {
  const files = [];
  const subcategories = [];
  let cmcontinue = '';
  for (let page = 0; page < 20; page += 1) {
    const url =
      `https://commons.wikimedia.org/w/api.php?action=query&list=categorymembers&cmtitle=${encodeURIComponent(categoryTitle)}` +
      `&cmtype=file|subcat&cmlimit=500&format=json&origin=*${cmcontinue ? `&cmcontinue=${encodeURIComponent(cmcontinue)}` : ''}`;
    const data = await fetchJson(url);
    for (const member of data.query?.categorymembers ?? []) {
      if (member.ns === 6) files.push(member.title);
      else if (member.ns === 14) subcategories.push(member.title);
    }
    cmcontinue = data.continue?.cmcontinue ?? '';
    if (!cmcontinue) break;
  }
  return { files, subcategories };
}

async function collectCommonsCategory(query, limit, nextId, licenseNotesOut = []) {
  const root = `Category:${query.replace(/^Category:/i, '').trim().replace(/ /g, '_')}`;
  const seenCategories = new Set([root.toLowerCase()]);
  const queue = [{ title: root, depth: 0 }];
  const fileTitles = [];
  const seenFiles = new Set();

  while (queue.length > 0 && fileTitles.length < limit) {
    const { title, depth } = queue.shift();
    const { files, subcategories } = await listCommonsCategoryMembers(title);
    for (const file of files) {
      if (!seenFiles.has(file)) {
        seenFiles.add(file);
        fileTitles.push(file);
      }
    }
    if (depth >= COMMONS_CRAWL_MAX_DEPTH) continue;
    for (const sub of subcategories) {
      const key = sub.toLowerCase();
      if (seenCategories.has(key) || seenCategories.size >= COMMONS_CRAWL_MAX_CATEGORIES) continue;
      if (!key.includes('gehrig')) continue;
      seenCategories.add(key);
      queue.push({ title: sub, depth: depth + 1 });
    }
  }

  const titles = fileTitles.slice(0, limit);
  const infoPages = [];
  for (let index = 0; index < titles.length; index += 50) {
    const batch = titles.slice(index, index + 50);
    const infoUrl = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(batch.join('|'))}&prop=imageinfo&iiprop=url|size|mime|user|extmetadata&format=json&origin=*`;
    const infoData = await fetchJson(infoUrl);
    infoPages.push(...Object.values(infoData.query?.pages ?? {}));
  }
  const usable = infoPages.filter((page) => commonsFileIsWorthRecording(page.imageinfo?.[0]));
  console.log(`commonscat ${root}: ${seenCategories.size} categor${seenCategories.size === 1 ? 'y' : 'ies'}, ${titles.length} file(s) listed, ${usable.length} usable image(s)`);
  return mapCommonsPages(usable, `Wikimedia Commons category crawl of ${root}`, nextId, licenseNotesOut);
}

async function collectDpla(query, limit, nextId) {
  // Fails fast rather than silently skipping the source when no key is
  // configured -- matches #3551's fail-closed posture (see
  // DplaApiKeyMissingError in content-pipeline-dpla-adapter.ts).
  const apiKey = requireDplaApiKey();
  const url = buildDplaSearchUrl(query, limit, apiKey);
  const data = await fetchJson(url);
  const docs = data.docs ?? [];
  return docs.map((doc) => baseCandidate({ id: nextId(), ...mapDplaDocToCandidateFields(doc, query) }));
}

async function collectInternetArchive(query, limit, nextId) {
  const docs = await fetchInternetArchiveDocs(query, limit);
  return docs
    .map((doc) => mapInternetArchiveDocToCandidateFields(doc, query))
    .filter((fields) => fields != null)
    .map((fields) => baseCandidate({ id: nextId(), ...fields }));
}

async function collectChroniclingAmerica(query, limit, nextId) {
  const items = await fetchChroniclingAmericaItems(query, limit);
  return items
    .map((item) => mapChroniclingAmericaItemToCandidateFields(item, query))
    .filter((fields) => fields != null)
    .map((fields) =>
      baseCandidate({
        id: nextId(),
        ...fields,
        // Search hits name IIIF/tile images; archive ingest prefers jp2 from resource fo=json (#5110).
        originalFileUrl: fields.imageUrl || fields.originalFileUrl,
      }),
    );
}

async function collectNara(query, limit, nextId) {
  const hits = await fetchNaraCatalogHits(query, limit);
  return hits
    .map((item) => mapNaraHitToCandidateFields(item, query))
    .filter((fields) => fields != null)
    .map((fields) => baseCandidate({ id: nextId(), ...fields }));
}

async function collectEuropeana(query, limit, nextId) {
  const items = await fetchEuropeanaItems(query, limit);
  return items
    .map((item) => mapEuropeanaItemToCandidateFields(item, query))
    .filter((fields) => fields != null)
    .map((fields) => baseCandidate({ id: nextId(), ...fields }));
}

async function collectSmithsonian(query, limit, nextId) {
  const rows = await fetchSmithsonianRows(query, limit);
  return rows
    .map((item) => mapSmithsonianRowToCandidateFields(item, query))
    .filter((fields) => fields != null)
    .map((fields) => baseCandidate({ id: nextId(), ...fields }));
}

// #4839: lougehrig.com, the CMG Worldwide site. Opt-in only (`--sources lougehrig`); never in DEFAULT_SOURCES.
// A small fixed site, so every query returns the same set: the pages, news posts and media are fetched once per
// run and the known-URL check drops the repeats. Metadata and provenance only; nothing is downloaded or hosted.
let lougehrigSiteCache = null;

async function loadLougehrigSite() {
  if (!lougehrigSiteCache) {
    const rest = (route, fields) => `${LOUGEHRIG_REST}/${route}?per_page=100&_fields=${fields}`;
    lougehrigSiteCache = Promise.all([
      fetchJson(rest('pages', 'id,slug,link,title,date,modified,content')),
      fetchJson(rest('posts', 'id,link,title,date,excerpt,content')),
      fetchJson(rest('media', 'id,date,source_url,mime_type')),
    ]).then(([pages, posts, media]) => ({ pages, posts, media }));
    lougehrigSiteCache.catch(() => {
      lougehrigSiteCache = null; // a failed run must not poison the next query
    });
  }
  return lougehrigSiteCache;
}

async function collectLougehrig(_query, _limit, nextId) {
  const site = await loadLougehrigSite();
  return buildLougehrigCandidateFields(site).map((fields) => {
    const { kind, heldDoNotHost, ...rest } = fields;
    const candidate = baseCandidate({
      id: nextId(),
      sourceType: 'operator',
      sourceName: LOUGEHRIG_SOURCE_NAME,
      sourceOwner: 'CMG Worldwide',
      sourceDomain: 'lougehrig.com',
      sourceCitation: `${LOUGEHRIG_ORIGIN} (${kind}), CMG Worldwide`,
      ...rest,
    });
    if (heldDoNotHost) {
      candidate.admin_notes = `${candidate.admin_notes} HOLD, DO NOT HOST: credited to AP or Getty (Product Authority, 2026-11-19).`;
      candidate.review_priority = 'low';
    }
    return candidate;
  });
}

async function collectWikidata(query, limit, nextId) {
  const hits = await fetchWikidataSearchHits(query, limit);
  return hits
    .map((hit) => mapWikidataSearchHitToCandidateFields(hit, query))
    .filter((fields) => fields != null)
    .map((fields) => baseCandidate({ id: nextId(), ...fields }));
}

async function collectHathiTrust(query, limit, nextId) {
  const result = await fetchHathiTrustQueryResult(query, limit);
  if (result.emptyReason === 'no_wikidata_p243_oclc') {
    console.log(
      `hathitrust "${query}": 0 OCLC ids via Wikidata P243; skipping Brief API (#5915 / #5919)`,
    );
  } else if (result.candidates.length === 0) {
    console.log(
      `hathitrust "${query}": ${result.oclcIdsResolved} OCLC id(s) resolved; Brief API returned 0 mappable records`,
    );
  }
  return result.candidates.map((fields) => baseCandidate({ id: nextId(), ...fields }));
}

async function collectMetMuseum(query, limit, nextId) {
  const rows = await fetchMetMuseumCandidatesForQuery(query, limit);
  return rows.map((fields) => baseCandidate({ id: nextId(), ...fields }));
}

// #5853: Crossref Works API. Opt-in only; never in DEFAULT_SOURCES. Keyless replacement domain.
async function collectCrossref(query, limit, nextId) {
  await spaceRequest('https://api.crossref.org/works');
  const rows = await fetchCrossrefCandidatesForQuery(query, limit);
  return rows.map((fields) => baseCandidate({ id: nextId(), ...fields }));
}

// #5853: Digital Commonwealth Blacklight JSON search. Opt-in only; never in DEFAULT_SOURCES.
async function collectDigitalCommonwealth(query, limit, nextId) {
  await spaceRequest('https://www.digitalcommonwealth.org/search.json');
  const items = await fetchDigitalCommonwealthItems(query, limit);
  return items
    .map((item) => mapDigitalCommonwealthItemToCandidateFields(item, query))
    .filter((fields) => fields != null)
    .map((fields) => baseCandidate({ id: nextId(), ...fields }));

}

// #5853: Retrosheet event zips + notice.txt. Opt-in only; never in DEFAULT_SOURCES.
// Never requests /boxesetc/ or /gamelogs/ (robots.txt). SABR automated access stays out (#5929).
async function collectRetrosheet(query, limit, nextId) {
  await spaceRequest('https://www.retrosheet.org/notice.txt');
  const rows = await fetchRetrosheetSeasonCandidates(query, limit);
  return rows.map((fields) => baseCandidate({ id: nextId(), ...fields }));
}

const COLLECTORS = {
  openverse: collectOpenverse,
  loc: collectLibraryOfCongress,
  wikimedia: collectWikimediaCommons,
  commonscat: collectCommonsCategory,
  dpla: collectDpla,
  internetarchive: collectInternetArchive,
  chroniclingamerica: collectChroniclingAmerica,
  nara: collectNara,
  europeana: collectEuropeana,
  smithsonian: collectSmithsonian,
  lougehrig: collectLougehrig,
  wikidata: collectWikidata,
  hathitrust: collectHathiTrust,
  digitalcommonwealth: collectDigitalCommonwealth,
  metmuseum: collectMetMuseum,
  retrosheet: collectRetrosheet,
  crossref: collectCrossref,
};

// A finished discovery run exits 0 even when a source stays down. Search-runs
// already record source_error. The workflow imports the sources that
// succeeded, then a later step fails the job so the outage stays visible.
export function decideDiscoveryExit() {
  return 0;
}

export async function runDiscovery(options, fetchImpl) {
  const previousFetch = globalThis.fetch;
  if (fetchImpl) globalThis.fetch = fetchImpl;
  try {
    return await runDiscoveryWithFetch(options);
  } finally {
    lougehrigSiteCache = null;
    if (fetchImpl) globalThis.fetch = previousFetch;
  }
}

/**
 * #4868: only curated registries count as already recorded. The discovery run
 * output (`*external-discovery*.json`) is a leftover of earlier runs, not a
 * record of what reached production D1, so reading it hid real photograph
 * records from the importer, which already de-duplicates against D1.
 */
export function isKnownUrlRegistryFile(fileName) {
  return fileName.endsWith('.json') && !fileName.includes('external-discovery');
}

function loadKnownNormalizedUrls() {
  const known = new Set();
  const dir = path.join(repoRoot, RESEARCH_DIR);
  if (!fs.existsSync(dir)) return known;
  for (const file of fs.readdirSync(dir)) {
    if (!isKnownUrlRegistryFile(file)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      for (const candidate of data.candidates ?? []) {
        const url = normalizeSourceUrl(candidate.source_url);
        if (url) known.add(url);
      }
    } catch {
      // Not a candidate registry.
    }
  }
  return known;
}

async function runDiscoveryWithFetch(options) {
  const gap = (name, fallback) => {
    const parsed = Number(process.env[name] ?? fallback);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  refusedHostFamilies.clear();
  lastRequestAtByHost.clear();
  locRetryBaseDelayMs = gap('DISCOVERY_LOC_RETRY_BASE_DELAY_MS', 20000);
  hostSpacing = {
    'loc.gov': gap('DISCOVERY_LOC_INTERVAL_MS', 4000),
    'wikimedia.org': gap('DISCOVERY_WIKIMEDIA_INTERVAL_MS', 3000),
    'digitalcommonwealth.org': gap('DISCOVERY_DIGITALCOMMONWEALTH_INTERVAL_MS', 5000),
    'retrosheet.org': gap('DISCOVERY_RETROSHEET_INTERVAL_MS', 2000),
  };
  const nextId = makeCandidateIdFactory();
  const knownUrls = loadKnownNormalizedUrls();
  const allCandidates = [];
  const errors = [];
  const searchRuns = [];
  const licenseNotes = [];
  const runTimestamp = new Date().toISOString().replace(/[:.]/g, '-');

  const queries = splitQueries(options.query);
  if (queries.length === 0) throw new Error('--query must contain at least one search query');
  const pauseMs = Number(process.env.DISCOVERY_QUERY_PAUSE_MS ?? 2000);

  // One source, one query. `fallbackFor` names the planned source this run stands in for (#5569).
  const attempt = async (source, queryIndex, query, { fallbackFor = null, page = options.page } = {}) => {
    const collector = COLLECTORS[source];
    if (queryIndex > 0 && Number.isFinite(pauseMs) && pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    const runUid = `run-${source}-${runTimestamp}${queries.length > 1 ? `-q${queryIndex + 1}` : ''}`;
    let resultCount = 0;
    let newCount = 0;
    let collectionError = null;
    try {
      const collected = await collector(query, options.limit, nextId, licenseNotes, { page, dateEnd: options.dateEnd });
      const candidates = [];
      let duplicateCount = 0;
      for (const candidate of collected) {
        if (options.dateEnd && candidate.date_or_period) {
          candidate.provenance_notes = `${candidate.provenance_notes} First-publication date ${candidate.date_or_period} sourced from ${source}.`;
        }
        const normalized = normalizeSourceUrl(candidate.source_url);
        if (normalized && knownUrls.has(normalized)) {
          duplicateCount += 1;
          continue;
        }
        if (normalized) knownUrls.add(normalized);
        candidates.push(candidate);
      }
      resultCount = collected.length;
      newCount = candidates.length;
      console.log(`${source} "${query}": collected ${collected.length} candidate(s), ${duplicateCount} already recorded${fallbackFor ? ` (fallback for ${fallbackFor})` : ''}`);
      allCandidates.push(...candidates);
    } catch (error) {
      collectionError = error;
      const message = errorMessage(error);
      errors.push(`${source} "${query}": ${message}`);
      console.error(`${source} "${query}" failed: ${message}`);
    }

    const status = determineSearchRunTerminalStatus({
      resultCount,
      requestedLimit: options.limit,
      error: collectionError,
    });

    const filters = {};
    if (page > 1) filters.page = page;
    if (options.dateEnd) filters.dateEnd = options.dateEnd;
    if (fallbackFor) filters.fallback_for = fallbackFor;
    searchRuns.push({
      run_uid: runUid,
      source_domain: SOURCE_DOMAINS[source],
      query,
      result_limit: options.limit,
      status,
      discovered_count: resultCount,
      new_count: newCount,
      error_count: collectionError ? 1 : 0,
      error_summary: collectionError ? errorMessage(collectionError) : null,
      ...(Object.keys(filters).length > 0 ? { filters: JSON.stringify(filters) } : {}),
    });
  };

  const locOn = locDiscoveryEnabled();
  const isOff = (source) => !locOn && LOC_SOURCES.includes(source);
  const skipped = options.sources.filter(isOff);
  if (skipped.length > 0) console.log(`Skipped ${skipped.join(', ')}: ${LOC_OFF_MESSAGE}.`);
  const sources = options.sources.filter((source) => !isOff(source));
  const fallbackSources = (options.fallbackSources ?? []).filter((source) => !isOff(source));

  for (const source of sources) {
    for (const [queryIndex, query] of queries.entries()) await attempt(source, queryIndex, query);
  }

  // #5569: when the planned source failed or found nothing new, draw from the approved list until one source
  // brings in at least one new candidate, so every run reaches the archive when any approved source can.
  if (fallbackSources.length > 0 && allCandidates.length === 0) {
    const tried = new Set(options.sources);
    const plannedLabel = options.sources.join(',');
    for (const source of fallbackSources) {
      if (tried.has(source)) continue;
      tried.add(source);
      for (const [queryIndex, query] of queries.entries()) await attempt(source, queryIndex, query, { fallbackFor: plannedLabel, page: 1 });
      if (allCandidates.length > 0) break;
    }
  }

  const qualifiedCandidates = applyCopyQuality(allCandidates, loadCopyQualityLists(repoRoot));

  const registry = {
    schema_version: '1',
    registry_class: 'operator_export',
    description: `Automated discovery export from Openverse/LOC/Wikimedia Commons for ${queries.length > 1 ? `${queries.length} queries (${queries.join(' | ')})` : `query "${queries[0]}"`}. Every candidate is unreviewed (rights_status=unknown, review_status=pending_review, publication_status=not_ready). Not approved for publication.`,
    registry_purpose: 'operator_export',
    content_evidence_level: 'mixed', // real (non-synthetic) discovery leads, not yet operator-verified -- schema's enum has no exact "pending review" value
    updated_at: new Date().toISOString(),
    candidates: qualifiedCandidates,
  };

  const outPath = path.isAbsolute(options.out) ? options.out : path.join(repoRoot, options.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(registry, null, 2) + '\n', 'utf8');

  const runsOutPath = outPath.replace(/\.json$/, '') + '.search-runs.json';
  fs.writeFileSync(runsOutPath, JSON.stringify({ search_runs: searchRuns }, null, 2) + '\n', 'utf8');

  console.log(`\nWrote ${qualifiedCandidates.length} candidate(s) to ${path.relative(repoRoot, outPath)}`);
  console.log(`Wrote ${searchRuns.length} search-run record(s) to ${path.relative(repoRoot, runsOutPath)}`);

  if (licenseNotes.length > 0) {
    const licenseNotesOutPath = outPath.replace(/\.json$/, '') + '.license-notes.json';
    fs.writeFileSync(licenseNotesOutPath, JSON.stringify({ license_notes: licenseNotes }, null, 2) + '\n', 'utf8');
    console.log(`Wrote ${licenseNotes.length} Wikimedia Commons license note(s) to ${path.relative(repoRoot, licenseNotesOutPath)}`);
  }
  const exitCode = decideDiscoveryExit(errors.length, sources.length * queries.length);
  if (errors.length > 0) {
    console.error(`\n${errors.length} error(s) occurred:`);
    for (const error of errors) console.error(`  - ${error}`);
    if (errors.length < searchRuns.length) {
      console.error(
        'Other sources still produced candidates. Import those results. The discovery job reports this source outage after import.',
      );
    } else {
      console.error('Every requested source stayed down after retries. No candidates to import. The discovery job reports this outage.');
    }
  }
  console.log('\nNext steps:');
  console.log('1. Record each search run (POST start, then POST complete with the same run_uid) against');
  console.log('   /api/admin/content-pipeline/search-runs and /api/admin/content-pipeline/search-runs/complete');
  console.log(`   using the entries in ${path.relative(repoRoot, runsOutPath)} -- this is #3551's audit trail for the`);
  console.log('   attempt regardless of whether any candidates end up imported.');
  console.log('2. Validate and import discovered candidates via');
  console.log(`   node --experimental-strip-types scripts/content-pipeline/import-seed-candidates.mjs --file ${options.out} --database lgfc-litedev --local --dry-run`);
  console.log('   (review the dry-run output, then drop --dry-run once satisfied — Development only, per #3552/#3554)');
  return { exitCode, candidates: qualifiedCandidates, searchRuns, errors };
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(errorMessage(error));
    printUsage();
    process.exitCode = 1;
    return;
  }
  const result = await runDiscovery(options);
  process.exitCode = result.exitCode;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main();
}
