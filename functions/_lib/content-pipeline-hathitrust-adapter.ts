// HathiTrust discovery adapter for #5853 PR2.
//
// Opt-in only (--sources hathitrust). Keyless bibliographic Brief API.
// HathiTrust Catalog HTML search is Cloudflare-gated from this environment;
// discovery therefore resolves OCLC control numbers via Wikidata (P243) for
// the query, then looks those identifiers up on the Brief API.
// Metadata only: never downloads volume pages and never records a rights conclusion.

// No relative import of the Wikidata adapter: keep each adapter self-contained
// for Node strip-types / tsc path rules used by other content-pipeline adapters.

export const HATHITRUST_BRIEF_API_URL = "https://catalog.hathitrust.org/api/volumes/brief/json";
export const HATHITRUST_SOURCE_DOMAIN = "hathitrust.org";
export const HATHITRUST_USER_AGENT =
  "LGFC-Gehrig-Content-Discovery/1.0 (lougehrigfanclub.com; contact via site)";
const WIKIDATA_API_URL = "https://www.wikidata.org/w/api.php";

export class HathiTrustHttpError extends Error {
  status: number;

  constructor(url: string, status: number) {
    super(`${url} -> HTTP ${status}`);
    this.name = "HathiTrustHttpError";
    this.status = status;
  }
}

export type HathiTrustCandidateFields = {
  title: string;
  sourceType: "archive";
  sourceName: "HathiTrust";
  sourceOwner?: string;
  sourceDomain: typeof HATHITRUST_SOURCE_DOMAIN;
  sourceUrl: string;
  summary: string;
  dateOrPeriod: string;
  contentType: "article";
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

type FetchLike = (input: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "status" | "json">>;

type HtRecord = {
  recordURL?: string;
  titles?: string[];
  publishDates?: string[];
  oclcs?: string[];
};

type HtItem = {
  orig?: string;
  fromRecord?: string;
  htid?: string;
  itemURL?: string;
  rightsCode?: string;
};

function firstTitle(record: HtRecord): string {
  const title = record.titles?.find((t) => String(t ?? "").trim());
  return title ? String(title).trim() : "";
}

function firstPublishDate(record: HtRecord): string {
  const date = record.publishDates?.find((d) => String(d ?? "").trim());
  return date ? String(date).trim() : "undated";
}

export function buildHathiTrustBriefUrl(oclcIds: string[]): string {
  const ids = [...new Set(oclcIds.map((id) => String(id).trim()).filter(Boolean))].slice(0, 20);
  if (ids.length === 0) {
    throw new Error("HathiTrust Brief API requires at least one OCLC id");
  }
  const query = ids.map((id) => `oclc:${encodeURIComponent(id)}`).join(";");
  return `${HATHITRUST_BRIEF_API_URL}/${query}`;
}

export function mapHathiTrustRecordToCandidateFields(
  recordId: string,
  record: HtRecord,
  items: HtItem[],
  query: string,
  oclcId: string,
): HathiTrustCandidateFields | null {
  const title = firstTitle(record);
  if (!title) return null;
  const recordUrl = String(record.recordURL ?? "").trim() || `https://catalog.hathitrust.org/Record/${recordId}`;
  const publishDate = firstPublishDate(record);
  const rightsCodes = [...new Set(items.map((item) => String(item.rightsCode ?? "").trim()).filter(Boolean))];
  const institutions = [...new Set(items.map((item) => String(item.orig ?? "").trim()).filter(Boolean))];
  const firstItemUrl = items.map((item) => String(item.itemURL ?? "").trim()).find(Boolean);

  return {
    title,
    sourceType: "archive",
    sourceName: "HathiTrust",
    sourceOwner: institutions[0] || undefined,
    sourceDomain: HATHITRUST_SOURCE_DOMAIN,
    sourceUrl: recordUrl,
    summary: `${title} (${publishDate}). HathiTrust catalog record ${recordId}.`,
    dateOrPeriod: publishDate,
    contentType: "article",
    provenanceNotes: [
      `HathiTrust Brief API lookup for query "${query}" via OCLC ${oclcId}.`,
      `Record ${recordId}.`,
      `Institutions: ${institutions.join(", ") || "none"}.`,
      `Item rightsCode values: ${rightsCodes.join(", ") || "none"}.`,
      "Catalog HTML keyword search is not used (Cloudflare-gated); OCLC ids come from Wikidata P243.",
      "No LGFC rights conclusion.",
    ].join(" "),
    sourceRecordId: recordId,
    sourceCitation: `HathiTrust Record ${recordId} (OCLC ${oclcId})`,
    rightsStatus: "unknown",
    rightsEvidence: {
      evidence_type: "other",
      evidence_text: `HathiTrust item rightsCode(s): ${rightsCodes.join(", ") || "none"}. Verbatim from Brief API; not an LGFC clearance.`,
      evidence_url: firstItemUrl || recordUrl,
    },
  };
}

function isRetryable(error: unknown): boolean {
  if (error instanceof HathiTrustHttpError) {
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

export async function resolveOclcIdsViaWikidata(
  query: string,
  limit: number,
  fetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<string[]> {
  const searchParams = new URLSearchParams({
    action: "wbsearchentities",
    search: query,
    language: "en",
    uselang: "en",
    type: "item",
    limit: String(Math.min(Math.max(1, Math.floor(limit)), 20)),
    format: "json",
    origin: "*",
  });
  const searchUrl = `${WIKIDATA_API_URL}?${searchParams.toString()}`;
  const searchData = await withRetry(async () => {
    const response = await fetchImpl(searchUrl, {
      headers: {
        "User-Agent": HATHITRUST_USER_AGENT,
        Accept: "application/json",
      },
    });
    if (!response.ok) throw new HathiTrustHttpError(searchUrl, response.status);
    return (await response.json()) as { search?: Array<{ id?: string }> };
  }, delay);

  const ids = (searchData.search ?? [])
    .map((hit) => String(hit.id ?? "").trim())
    .filter((id) => /^Q\d+$/i.test(id));
  if (ids.length === 0) return [];

  const params = new URLSearchParams({
    action: "wbgetentities",
    ids: ids.join("|"),
    props: "claims",
    languages: "en",
    format: "json",
    origin: "*",
  });
  const url = `${WIKIDATA_API_URL}?${params.toString()}`;
  const data = await withRetry(async () => {
    const response = await fetchImpl(url, {
      headers: {
        "User-Agent": HATHITRUST_USER_AGENT,
        Accept: "application/json",
      },
    });
    if (!response.ok) throw new HathiTrustHttpError(url, response.status);
    return (await response.json()) as {
      entities?: Record<string, { claims?: { P243?: Array<{ mainsnak?: { datavalue?: { value?: string } } }> } }>;
    };
  }, delay);

  const oclcs: string[] = [];
  for (const entity of Object.values(data.entities ?? {})) {
    for (const claim of entity.claims?.P243 ?? []) {
      const value = String(claim.mainsnak?.datavalue?.value ?? "").trim();
      if (value) oclcs.push(value);
    }
  }
  return [...new Set(oclcs)].slice(0, Math.min(limit, 20));
}

export async function fetchHathiTrustRecordsByOclc(
  oclcIds: string[],
  fetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<Array<{ oclcId: string; recordId: string; record: HtRecord; items: HtItem[] }>> {
  if (oclcIds.length === 0) return [];
  const url = buildHathiTrustBriefUrl(oclcIds);
  const data = await withRetry(async () => {
    const response = await fetchImpl(url, {
      headers: {
        "User-Agent": HATHITRUST_USER_AGENT,
        Accept: "application/json",
      },
    });
    if (!response.ok) throw new HathiTrustHttpError(url, response.status);
    return (await response.json()) as Record<
      string,
      {
        records?: Record<string, HtRecord>;
        items?: HtItem[];
      }
    >;
  }, delay);

  const out: Array<{ oclcId: string; recordId: string; record: HtRecord; items: HtItem[] }> = [];
  for (const [key, payload] of Object.entries(data)) {
    const oclcId = key.replace(/^oclc:/i, "");
    const records = payload.records ?? {};
    const items = payload.items ?? [];
    for (const [recordId, record] of Object.entries(records)) {
      const recordItems = items.filter((item) => String(item.fromRecord ?? "") === recordId);
      out.push({ oclcId, recordId, record, items: recordItems.length ? recordItems : items });
    }
  }
  return out;
}

export type HathiTrustQueryResult = {
  candidates: HathiTrustCandidateFields[];
  /** Wikidata P243 OCLC ids resolved for this query (0 means Brief API was not called). */
  oclcIdsResolved: number;
  /** Set when the adapter intentionally returns no candidates. */
  emptyReason: null | "no_wikidata_p243_oclc";
};

export async function fetchHathiTrustQueryResult(
  query: string,
  limit: number,
  fetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<HathiTrustQueryResult> {
  const oclcIds = await resolveOclcIdsViaWikidata(query, limit, fetchImpl, delay);
  if (oclcIds.length === 0) {
    return {
      candidates: [],
      oclcIdsResolved: 0,
      emptyReason: "no_wikidata_p243_oclc",
    };
  }
  const rows = await fetchHathiTrustRecordsByOclc(oclcIds, fetchImpl, delay);
  const mapped: HathiTrustCandidateFields[] = [];
  for (const row of rows) {
    const fields = mapHathiTrustRecordToCandidateFields(
      row.recordId,
      row.record,
      row.items,
      query,
      row.oclcId,
    );
    if (fields) mapped.push(fields);
    if (mapped.length >= limit) break;
  }
  return {
    candidates: mapped,
    oclcIdsResolved: oclcIds.length,
    emptyReason: null,
  };
}

export async function fetchHathiTrustCandidatesForQuery(
  query: string,
  limit: number,
  fetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<HathiTrustCandidateFields[]> {
  const result = await fetchHathiTrustQueryResult(query, limit, fetchImpl, delay);
  return result.candidates;
}
