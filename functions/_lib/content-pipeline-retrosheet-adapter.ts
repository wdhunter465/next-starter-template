// Retrosheet discovery adapter for #5853 (SABR replacement).
//
// Opt-in only (--sources retrosheet). Keyless file discovery via /events/<year>eve.zip.
// Metadata only: never downloads zip bytes in discovery, never records a rights conclusion.
// robots.txt (2026-12-10): Disallow /boxesetc/ and /gamelogs/; other paths allowed.
// notice.txt must appear with any transfer of Retrosheet data (stored verbatim as evidence).

export const RETROSHEET_ORIGIN = "https://www.retrosheet.org";
export const RETROSHEET_NOTICE_URL = `${RETROSHEET_ORIGIN}/notice.txt`;
export const RETROSHEET_SOURCE_DOMAIN = "retrosheet.org";
export const RETROSHEET_USER_AGENT =
  "LGFC-Gehrig-Content-Discovery/1.0 (lougehrigfanclub.com; contact via site)";

/** Canonical notice Retrosheet requires with any redistribution of its data. */
export const RETROSHEET_NOTICE =
  'The information used here was obtained free of charge from and is copyrighted by Retrosheet. Interested parties may contact Retrosheet at "www.retrosheet.org".';

/** Path prefixes robots.txt Disallow for User-agent: * (do not request these). */
export const RETROSHEET_DISALLOWED_PATH_PREFIXES = ["/boxesetc/", "/gamelogs/"] as const;

/** Gehrig MLB seasons used when the query has no explicit year. */
export const RETROSHEET_GEHRIG_SEASONS = [
  1923, 1924, 1925, 1926, 1927, 1928, 1929, 1930, 1931, 1932, 1933, 1934, 1935, 1936, 1937, 1938, 1939,
] as const;

export class RetrosheetHttpError extends Error {
  status: number;

  constructor(url: string, status: number) {
    super(`${url} -> HTTP ${status}`);
    this.name = "RetrosheetHttpError";
    this.status = status;
  }
}

export class RetrosheetRobotsBlockedError extends Error {
  constructor(url: string) {
    super(`Retrosheet robots.txt blocks automated requests to ${url}`);
    this.name = "RetrosheetRobotsBlockedError";
  }
}

export type RetrosheetCandidateFields = {
  title: string;
  sourceType: "archive";
  sourceName: "Retrosheet";
  sourceDomain: typeof RETROSHEET_SOURCE_DOMAIN;
  sourceUrl: string;
  summary: string;
  dateOrPeriod: string;
  contentType: "other";
  provenanceNotes: string;
  sourceRecordId: string;
  sourceCitation: string;
  rightsStatus: "unknown";
  rightsEvidence: {
    evidence_type: "other";
    evidence_text: string;
    evidence_url?: string;
  };
};

type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Pick<Response, "ok" | "status" | "text">>;

export function isRetrosheetUrlAllowed(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== "retrosheet.org" && host !== "www.retrosheet.org") return false;
    let pathname = parsed.pathname || "/";
    if (!pathname.startsWith("/")) pathname = `/${pathname}`;
    // robots also lists //boxesetc/ and //gamelogs/
    const normalized = pathname.replace(/^\/+/, "/").toLowerCase();
    for (const prefix of RETROSHEET_DISALLOWED_PATH_PREFIXES) {
      if (normalized === prefix.slice(0, -1) || normalized.startsWith(prefix)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function assertRetrosheetUrlAllowed(url: string): void {
  if (!isRetrosheetUrlAllowed(url)) {
    throw new RetrosheetRobotsBlockedError(url);
  }
}

export function buildRetrosheetEventZipUrl(year: number): string {
  return `${RETROSHEET_ORIGIN}/events/${year}eve.zip`;
}

/** Years mentioned in the query that fall in Gehrig's MLB seasons; otherwise the Gehrig list. */
export function seasonsForRetrosheetQuery(query: string): number[] {
  const years = [...String(query ?? "").matchAll(/\b(19\d{2}|20\d{2})\b/g)].map((m) => Number(m[1]));
  const inEra = [...new Set(years.filter((y) => (RETROSHEET_GEHRIG_SEASONS as readonly number[]).includes(y)))];
  if (inEra.length > 0) return inEra.sort((a, b) => a - b);
  return [...RETROSHEET_GEHRIG_SEASONS];
}

export function mapRetrosheetSeasonToCandidateFields(
  year: number,
  query: string,
  noticeText: string,
): RetrosheetCandidateFields {
  const sourceUrl = buildRetrosheetEventZipUrl(year);
  assertRetrosheetUrlAllowed(sourceUrl);
  const notice = noticeText.trim() || RETROSHEET_NOTICE;
  return {
    title: `Retrosheet event files ${year}`,
    sourceType: "archive",
    sourceName: "Retrosheet",
    sourceDomain: RETROSHEET_SOURCE_DOMAIN,
    sourceUrl,
    summary: `Retrosheet play-by-play and box-score event files for ${year} (query "${query}"). Notice required on any redistribution.`,
    dateOrPeriod: String(year),
    contentType: "other",
    provenanceNotes: [
      `Retrosheet /events/${year}eve.zip for query "${query}".`,
      "Discovery records the zip URL only; it does not download event bytes.",
      "Paths /boxesetc/ and /gamelogs/ are never requested (robots.txt).",
      "Not a rights clearance.",
    ].join(" "),
    sourceRecordId: `${year}eve`,
    sourceCitation: `Retrosheet, ${year} event files (${sourceUrl})`,
    rightsStatus: "unknown",
    rightsEvidence: {
      evidence_type: "other",
      evidence_text: `${notice} No LGFC rights conclusion.`,
      evidence_url: RETROSHEET_NOTICE_URL,
    },
  };
}

function isRetryable(error: unknown): boolean {
  if (error instanceof RetrosheetHttpError) {
    return error.status === 429 || error.status >= 500;
  }
  return true;
}

async function withRetry<T>(
  fn: () => Promise<T>,
  delay: (ms: number) => Promise<void>,
): Promise<T> {
  const maxAttempts = 3;
  const baseDelayMs = 500;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !isRetryable(error)) throw error;
      await delay(baseDelayMs * 2 ** (attempt - 1));
    }
  }
  throw lastError;
}

export async function fetchRetrosheetNotice(
  fetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<string> {
  assertRetrosheetUrlAllowed(RETROSHEET_NOTICE_URL);
  const text = await withRetry(async () => {
    const response = await fetchImpl(RETROSHEET_NOTICE_URL, {
      headers: {
        "User-Agent": RETROSHEET_USER_AGENT,
        Accept: "text/plain,*/*",
      },
    });
    if (!response.ok) throw new RetrosheetHttpError(RETROSHEET_NOTICE_URL, response.status);
    return response.text();
  }, delay);
  const trimmed = String(text ?? "").trim();
  return trimmed || RETROSHEET_NOTICE;
}

export async function fetchRetrosheetSeasonCandidates(
  query: string,
  limit: number,
  fetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<RetrosheetCandidateFields[]> {
  const cap = Math.min(Math.max(1, Math.floor(limit)), 50);
  const seasons = seasonsForRetrosheetQuery(query).slice(0, cap);
  const notice = await fetchRetrosheetNotice(fetchImpl, delay);
  return seasons.map((year) => mapRetrosheetSeasonToCandidateFields(year, query, notice));
}
