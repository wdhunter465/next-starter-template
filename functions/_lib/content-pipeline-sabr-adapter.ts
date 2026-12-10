// SABR discovery adapter for #5853.
//
// Opt-in only (--sources sabr). Keyless WordPress REST search
// (https://sabr.org/wp-json/wp/v2/search). Metadata only: never downloads media
// and never records a rights conclusion. SABR BioProject / Rucker Archive items
// are typically jointly owned and not open-licensed; evidence records that.

export const SABR_SEARCH_URL = "https://sabr.org/wp-json/wp/v2/search";
export const SABR_SOURCE_DOMAIN = "sabr.org";
export const SABR_USER_AGENT =
  "LGFC-Gehrig-Content-Discovery/1.0 (lougehrigfanclub.com; contact via site)";

export class SabrHttpError extends Error {
  status: number;

  constructor(url: string, status: number) {
    super(`${url} -> HTTP ${status}`);
    this.name = "SabrHttpError";
    this.status = status;
  }
}

export type SabrCandidateFields = {
  title: string;
  sourceType: "archive";
  sourceName: "SABR";
  sourceOwner?: string;
  sourceDomain: typeof SABR_SOURCE_DOMAIN;
  sourceUrl: string;
  summary: string;
  dateOrPeriod: string;
  contentType: "photo" | "article" | "other";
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

export type SabrSearchHit = {
  id?: number | string;
  title?: string;
  url?: string;
  type?: string;
  subtype?: string;
};

export function buildSabrSearchUrl(query: string, limit: number): string {
  const perPage = Math.min(Math.max(1, Math.floor(limit)), 100);
  const params = new URLSearchParams({
    search: query,
    per_page: String(perPage),
  });
  return `${SABR_SEARCH_URL}?${params.toString()}`;
}

export function contentTypeFromSubtype(subtype: string | undefined): "photo" | "article" | "other" {
  const value = String(subtype || "").toLowerCase();
  if (value.includes("rucker") || value.includes("image") || value.includes("photo")) return "photo";
  if (value.includes("post") || value.includes("bioproj") || value.includes("article")) return "article";
  return "other";
}

export function mapSabrSearchHitToCandidateFields(
  hit: SabrSearchHit,
  query: string,
): SabrCandidateFields | null {
  const id = hit.id == null ? "" : String(hit.id).trim();
  const sourceUrl = String(hit.url || "").trim();
  if (!id || !sourceUrl) return null;
  const title = String(hit.title || "").trim() || `SABR record ${id}`;
  const subtype = String(hit.subtype || hit.type || "").trim();
  const contentType = contentTypeFromSubtype(subtype);

  return {
    title,
    sourceType: "archive",
    sourceName: "SABR",
    sourceOwner: "Society for American Baseball Research",
    sourceDomain: SABR_SOURCE_DOMAIN,
    sourceUrl,
    summary: `${title}${subtype ? ` (${subtype})` : ""}.`,
    dateOrPeriod: "undated",
    contentType,
    provenanceNotes: [
      `SABR WordPress REST search for query "${query}".`,
      `Record ${id}.`,
      `subtype: ${subtype || "none"}.`,
      "SABR BioProject / Rucker Archive items are typically jointly owned by SABR and authors; no open license field in search results.",
      "No LGFC rights conclusion.",
    ].join(" "),
    sourceRecordId: id,
    sourceCitation: `SABR, ${id}${subtype ? ` (${subtype})` : ""}`,
    rightsStatus: "unknown",
    rightsEvidence: {
      evidence_type: "other",
      evidence_text:
        "SABR wp/v2/search returned no machine-readable license field. SABR BioProject biographies and Rucker Archive images are typically jointly owned by SABR and the authors; not an LGFC clearance.",
      evidence_url: sourceUrl,
    },
  };
}

function isRetryable(error: unknown): boolean {
  if (error instanceof SabrHttpError) {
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

export async function fetchSabrSearchHits(
  query: string,
  limit: number,
  fetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<SabrSearchHit[]> {
  const url = buildSabrSearchUrl(query, limit);
  const data = await withRetry(async () => {
    const response = await fetchImpl(url, {
      headers: {
        "User-Agent": SABR_USER_AGENT,
        Accept: "application/json",
      },
    });
    if (!response.ok) throw new SabrHttpError(url, response.status);
    return (await response.json()) as SabrSearchHit[];
  }, delay);
  const rows = Array.isArray(data) ? data : [];
  return rows.slice(0, Math.min(Math.max(1, Math.floor(limit)), 100));
}
