// Digital Commonwealth discovery adapter for #5853.
//
// Opt-in only (--sources digitalcommonwealth). Keyless Blacklight JSON search.
// Metadata only: never downloads media and never records a rights conclusion.
// robots.txt allows crawl with Crawl-Delay: 5; adapter uses /search.json only.

export const DIGITAL_COMMONWEALTH_SEARCH_URL = "https://www.digitalcommonwealth.org/search.json";
export const DIGITAL_COMMONWEALTH_SOURCE_DOMAIN = "digitalcommonwealth.org";
export const DIGITAL_COMMONWEALTH_USER_AGENT =
  "LGFC-Gehrig-Content-Discovery/1.0 (lougehrigfanclub.com; contact via site)";

export class DigitalCommonwealthHttpError extends Error {
  status: number;

  constructor(url: string, status: number) {
    super(`${url} -> HTTP ${status}`);
    this.name = "DigitalCommonwealthHttpError";
    this.status = status;
  }
}

export type DigitalCommonwealthCandidateFields = {
  title: string;
  sourceType: "archive";
  sourceName: "Digital Commonwealth";
  sourceOwner?: string;
  sourceDomain: typeof DIGITAL_COMMONWEALTH_SOURCE_DOMAIN;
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

type DcAttributes = Record<string, unknown>;

type DcItem = {
  id?: string;
  type?: string;
  attributes?: DcAttributes;
};

function firstScalar(value: unknown): string {
  if (Array.isArray(value)) {
    const hit = value.find((item) => item != null && String(item).trim() !== "");
    return hit == null ? "" : String(hit).trim();
  }
  if (value == null) return "";
  return String(value).trim();
}

function joinedScalars(value: unknown): string {
  if (Array.isArray(value)) {
    return value
      .map((item) => (item == null ? "" : String(item).trim()))
      .filter(Boolean)
      .join("; ");
  }
  return firstScalar(value);
}

export function buildDigitalCommonwealthSearchUrl(query: string, limit: number): string {
  const perPage = Math.min(Math.max(1, Math.floor(limit)), 100);
  const params = new URLSearchParams({
    q: query,
    per_page: String(perPage),
  });
  return `${DIGITAL_COMMONWEALTH_SEARCH_URL}?${params.toString()}`;
}

export function contentTypeFromGenre(genre: string): "photo" | "article" | "other" {
  const g = genre.toLowerCase();
  if (/(photo|negative|image|print|postcard)/.test(g)) return "photo";
  if (/(newspaper|text|book|periodical|manuscript|document)/.test(g)) return "article";
  return "other";
}

export function mapDigitalCommonwealthItemToCandidateFields(
  item: DcItem,
  query: string,
): DigitalCommonwealthCandidateFields | null {
  const attrs = item.attributes ?? {};
  const id = firstScalar(item.id) || firstScalar(attrs.id);
  if (!id) return null;
  const title = firstScalar(attrs.title_info_primary_tsi) || id;
  const dateOrPeriod = firstScalar(attrs.date_tsim) || firstScalar(attrs.date_edtf_ssm) || "undated";
  const creator = firstScalar(attrs.name_tsim);
  const institution = firstScalar(attrs.institution_name_ssi) || firstScalar(attrs.physical_location_ssim);
  const sourceUrl =
    firstScalar(attrs.identifier_uri_ss) || `https://www.digitalcommonwealth.org/search/${encodeURIComponent(id)}`;
  const rights = firstScalar(attrs.rights_ss);
  const license = firstScalar(attrs.license_ss);
  const genre = firstScalar(attrs.genre_basic_ssim);
  const notes = joinedScalars(attrs.note_tsim);

  return {
    title,
    sourceType: "archive",
    sourceName: "Digital Commonwealth",
    sourceOwner: creator || institution || undefined,
    sourceDomain: DIGITAL_COMMONWEALTH_SOURCE_DOMAIN,
    sourceUrl,
    summary: notes ? `${title}. ${notes}` : `${title} (${dateOrPeriod}).`,
    dateOrPeriod,
    contentType: contentTypeFromGenre(genre),
    provenanceNotes: [
      `Digital Commonwealth JSON search for query "${query}".`,
      `Record ${id}.`,
      `Institution: ${institution || "none"}.`,
      `Creator: ${creator || "none"}.`,
      `Genre: ${genre || "none"}.`,
      `rights_ss: ${rights || "none"}.`,
      `license_ss: ${license || "none"}.`,
      "No LGFC rights conclusion.",
    ].join(" "),
    sourceRecordId: id,
    sourceCitation: `Digital Commonwealth, ${id}${institution ? ` (${institution})` : ""}`,
    rightsStatus: "unknown",
    rightsEvidence: {
      evidence_type: "other",
      evidence_text: `Digital Commonwealth rights_ss: ${rights || "none"}. license_ss: ${license || "none"}. Verbatim from search.json; not an LGFC clearance.`,
      evidence_url: sourceUrl,
    },
  };
}

function isRetryable(error: unknown): boolean {
  if (error instanceof DigitalCommonwealthHttpError) {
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

export async function fetchDigitalCommonwealthItems(
  query: string,
  limit: number,
  fetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<DcItem[]> {
  const url = buildDigitalCommonwealthSearchUrl(query, limit);
  const data = await withRetry(async () => {
    const response = await fetchImpl(url, {
      headers: {
        "User-Agent": DIGITAL_COMMONWEALTH_USER_AGENT,
        Accept: "application/json",
      },
    });
    if (!response.ok) throw new DigitalCommonwealthHttpError(url, response.status);
    return (await response.json()) as { data?: DcItem[] };
  }, delay);
  return (data.data ?? []).slice(0, Math.min(Math.max(1, Math.floor(limit)), 100));
}
