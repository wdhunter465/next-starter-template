// Crossref Works API discovery adapter for #5853 (keyless replacement domain).
//
// Opt-in only (--sources crossref). Keyless public REST API.
// Metadata only: never downloads full text and never records a rights conclusion.
// Terms: Crossref REST API + robots.txt Allow:/ (checked 2026-12-14).
// Polite User-Agent required (Crossref etiquette).

export const CROSSREF_WORKS_API_URL = "https://api.crossref.org/works";
export const CROSSREF_SOURCE_DOMAIN = "crossref.org";
export const CROSSREF_USER_AGENT =
  "LGFC-Gehrig-Content-Discovery/1.0 (lougehrigfanclub.com; mailto:admin@lougehrigfanclub.com)";

export class CrossrefHttpError extends Error {
  status: number;

  constructor(url: string, status: number) {
    super(`${url} -> HTTP ${status}`);
    this.name = "CrossrefHttpError";
    this.status = status;
  }
}

export type CrossrefCandidateFields = {
  title: string;
  sourceType: "archive";
  sourceName: "Crossref";
  sourceDomain: typeof CROSSREF_SOURCE_DOMAIN;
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

export type CrossrefWork = {
  DOI?: string;
  title?: string[];
  URL?: string;
  publisher?: string;
  type?: string;
  issued?: { "date-parts"?: number[][] };
  license?: Array<{ URL?: string; content_version?: string }>;
  author?: Array<{ family?: string; given?: string }>;
};

type FetchLike = (input: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "status" | "json">>;

export function buildCrossrefWorksSearchUrl(query: string, limit: number): string {
  const rows = Math.min(Math.max(1, Math.floor(limit)), 20);
  const params = new URLSearchParams({
    query: query,
    rows: String(rows),
    select: "DOI,title,URL,publisher,type,issued,license,author",
  });
  return `${CROSSREF_WORKS_API_URL}?${params.toString()}`;
}

function issuedYear(work: CrossrefWork): string {
  const parts = work.issued?.["date-parts"]?.[0];
  if (!Array.isArray(parts) || parts.length === 0) return "undated";
  const year = Number(parts[0]);
  return Number.isFinite(year) && year > 0 ? String(year) : "undated";
}

function licenseEvidenceText(work: CrossrefWork): string {
  const licenses = Array.isArray(work.license) ? work.license : [];
  const urls = licenses
    .map((entry) => String(entry?.URL ?? "").trim())
    .filter((url) => /^https?:\/\//i.test(url));
  if (urls.length === 0) {
    return "Crossref Works metadata only. No license URL on this work. Not an LGFC rights conclusion.";
  }
  return `Crossref license URL(s) verbatim: ${urls.join(" | ")}. Recorded as evidence only; not an LGFC rights conclusion.`;
}

export function mapCrossrefWorkToCandidateFields(
  work: CrossrefWork,
  query: string,
): CrossrefCandidateFields | null {
  const doi = String(work.DOI ?? "").trim();
  if (!doi) return null;
  const title = String(work.title?.[0] ?? "").trim();
  if (!title) return null;

  const pageUrl =
    String(work.URL ?? "").trim() || `https://doi.org/${encodeURIComponent(doi)}`;
  const year = issuedYear(work);
  const publisher = String(work.publisher ?? "").trim();
  const type = String(work.type ?? "").trim();
  const authors = Array.isArray(work.author)
    ? work.author
        .map((a) => [a.given, a.family].filter(Boolean).join(" ").trim())
        .filter(Boolean)
        .slice(0, 3)
        .join("; ")
    : "";
  const licenseUrl = Array.isArray(work.license)
    ? String(work.license[0]?.URL ?? "").trim()
    : "";

  return {
    title,
    sourceType: "archive",
    sourceName: "Crossref",
    sourceDomain: CROSSREF_SOURCE_DOMAIN,
    sourceUrl: pageUrl,
    summary: `${title} (${year}). Crossref DOI ${doi}.`,
    dateOrPeriod: year,
    contentType: "other",
    provenanceNotes: [
      `Crossref Works API discovery for query "${query}".`,
      `DOI ${doi}.`,
      `Type: ${type || "none"}.`,
      `Publisher: ${publisher || "none"}.`,
      `Authors: ${authors || "none"}.`,
      "Metadata only; no full-text download.",
      "No LGFC rights conclusion.",
    ].join(" "),
    sourceRecordId: doi,
    sourceCitation: `Crossref DOI ${doi}${publisher ? ` (${publisher})` : ""}`,
    rightsStatus: "unknown",
    rightsEvidence: {
      evidence_type: "other",
      evidence_text: licenseEvidenceText(work),
      evidence_url: /^https?:\/\//i.test(licenseUrl) ? licenseUrl : pageUrl,
    },
  };
}

function isRetryable(error: unknown): boolean {
  if (error instanceof CrossrefHttpError) return error.status === 429 || error.status >= 500;
  return true;
}

async function withRetry<T>(fn: () => Promise<T>, delay: (ms: number) => Promise<void>): Promise<T> {
  const maxAttempts = 3;
  const baseDelayMs = 500;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt === maxAttempts || !isRetryable(error)) throw error;
      await delay(baseDelayMs * attempt);
    }
  }
  throw lastError;
}

export async function fetchCrossrefWorks(
  query: string,
  limit: number,
  fetchImpl: FetchLike = fetch,
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<CrossrefWork[]> {
  const url = buildCrossrefWorksSearchUrl(query, limit);
  const body = (await withRetry(async () => {
    const response = await fetchImpl(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": CROSSREF_USER_AGENT,
      },
    });
    if (!response.ok) throw new CrossrefHttpError(url, response.status);
    return response.json();
  }, delay)) as { message?: { items?: CrossrefWork[] } };

  const items = Array.isArray(body?.message?.items) ? body.message.items : [];
  return items.slice(0, Math.min(Math.max(1, Math.floor(limit)), 20));
}

export async function fetchCrossrefCandidatesForQuery(
  query: string,
  limit: number,
  fetchImpl: FetchLike = fetch,
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<CrossrefCandidateFields[]> {
  const works = await fetchCrossrefWorks(query, limit, fetchImpl, delay);
  const out: CrossrefCandidateFields[] = [];
  for (const work of works) {
    if (out.length >= limit) break;
    const fields = mapCrossrefWorkToCandidateFields(work, query);
    if (fields) out.push(fields);
  }
  return out;
}
