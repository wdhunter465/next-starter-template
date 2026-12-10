// Wikidata discovery adapter for #5853 PR2.
//
// Opt-in only (--sources wikidata). Keyless MediaWiki API.
// Metadata only: never downloads media and never records a rights conclusion.
// Terms: Wikimedia API terms + robots.txt allow api.php with polite User-Agent.

export const WIKIDATA_API_URL = "https://www.wikidata.org/w/api.php";
export const WIKIDATA_SOURCE_DOMAIN = "wikidata.org";
export const WIKIDATA_USER_AGENT =
  "LGFC-Gehrig-Content-Discovery/1.0 (lougehrigfanclub.com; contact via site)";

export class WikidataHttpError extends Error {
  status: number;

  constructor(url: string, status: number) {
    super(`${url} -> HTTP ${status}`);
    this.name = "WikidataHttpError";
    this.status = status;
  }
}

export type WikidataCandidateFields = {
  title: string;
  sourceType: "archive";
  sourceName: "Wikidata";
  sourceDomain: typeof WIKIDATA_SOURCE_DOMAIN;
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

type FetchLike = (input: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "status" | "json">>;

type WikidataSearchHit = {
  id?: string;
  label?: string;
  description?: string;
  concepturi?: string;
  url?: string;
};

export function buildWikidataSearchUrl(query: string, limit: number): string {
  const rows = Math.min(Math.max(1, Math.floor(limit)), 50);
  const params = new URLSearchParams({
    action: "wbsearchentities",
    search: query,
    language: "en",
    uselang: "en",
    type: "item",
    limit: String(rows),
    format: "json",
    origin: "*",
  });
  return `${WIKIDATA_API_URL}?${params.toString()}`;
}

export function mapWikidataSearchHitToCandidateFields(
  hit: WikidataSearchHit,
  query: string,
): WikidataCandidateFields | null {
  const id = String(hit.id ?? "").trim();
  if (!/^Q\d+$/i.test(id)) return null;
  const label = String(hit.label ?? "").trim() || id;
  const description = String(hit.description ?? "").trim();
  const conceptUri = String(hit.concepturi ?? `http://www.wikidata.org/entity/${id}`).trim();
  const pageUrl = conceptUri.replace("http://www.wikidata.org/entity/", "https://www.wikidata.org/wiki/");

  return {
    title: label,
    sourceType: "archive",
    sourceName: "Wikidata",
    sourceDomain: WIKIDATA_SOURCE_DOMAIN,
    sourceUrl: pageUrl,
    summary: description ? `${label} — ${description}` : label,
    dateOrPeriod: "undated",
    contentType: "other",
    provenanceNotes: [
      `Wikidata entity search for query "${query}".`,
      `Entity ${id}.`,
      description ? `Description: ${description}.` : "No English description.",
      "Structured facts only; not a rights clearance.",
    ].join(" "),
    sourceRecordId: id,
    sourceCitation: `Wikidata, ${id}`,
    rightsStatus: "unknown",
    rightsEvidence: {
      evidence_type: "other",
      evidence_text:
        "Wikidata item metadata (CC0 for structured data statements; human-readable text may use other licenses). No LGFC rights conclusion.",
      evidence_url: pageUrl,
    },
  };
}

function isRetryable(error: unknown): boolean {
  if (error instanceof WikidataHttpError) {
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

export async function fetchWikidataSearchHits(
  query: string,
  limit: number,
  fetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<WikidataSearchHit[]> {
  const url = buildWikidataSearchUrl(query, limit);
  const data = await withRetry(async () => {
    const response = await fetchImpl(url, {
      headers: {
        "User-Agent": WIKIDATA_USER_AGENT,
        Accept: "application/json",
      },
    });
    if (!response.ok) throw new WikidataHttpError(url, response.status);
    return (await response.json()) as { search?: WikidataSearchHit[] };
  }, delay);
  return data.search ?? [];
}
