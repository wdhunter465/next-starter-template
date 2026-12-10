// Met Museum Collection API discovery adapter for #5853 / #5955.
//
// Opt-in only (--sources metmuseum). Keyless public Collection API.
// Search uses /public/collection/v1.1/search (v1 /search retired 2026-10-01).
// Object metadata uses /public/collection/v1/objects/<id>.
// Metadata only: never downloads primary images and never records a rights conclusion.
// Swap for digitalnc.org (TLS unreachable from Cloud discovery runners).

export const METMUSEUM_SEARCH_API_URL =
  "https://collectionapi.metmuseum.org/public/collection/v1.1/search";
export const METMUSEUM_OBJECT_API_URL =
  "https://collectionapi.metmuseum.org/public/collection/v1/objects";
export const METMUSEUM_SOURCE_DOMAIN = "metmuseum.org";
export const METMUSEUM_USER_AGENT =
  "LGFC-Gehrig-Content-Discovery/1.0 (lougehrigfanclub.com; contact via site)";

export class MetMuseumHttpError extends Error {
  status: number;

  constructor(url: string, status: number) {
    super(`${url} -> HTTP ${status}`);
    this.name = "MetMuseumHttpError";
    this.status = status;
  }
}

export type MetMuseumCandidateFields = {
  title: string;
  sourceType: "museum";
  sourceName: "Metropolitan Museum of Art";
  sourceOwner?: string;
  sourceDomain: typeof METMUSEUM_SOURCE_DOMAIN;
  sourceUrl: string;
  summary: string;
  dateOrPeriod: string;
  contentType: "photo";
  provenanceNotes: string;
  sourceRecordId: string;
  sourceCitation: string;
  rightsStatus: "unknown";
  rightsEvidence: {
    evidence_type: "other";
    evidence_text: string;
    evidence_url?: string;
  };
  originalFileUrl?: string;
};

export type MetMuseumObject = {
  objectID?: number;
  title?: string;
  objectURL?: string;
  objectDate?: string;
  accessionNumber?: string;
  department?: string;
  medium?: string;
  creditLine?: string;
  artistDisplayName?: string;
  isPublicDomain?: boolean;
  primaryImage?: string;
  primaryImageSmall?: string;
  repository?: string;
};

type FetchLike = (input: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "status" | "json">>;

export function buildMetMuseumSearchUrl(query: string, limit: number): string {
  const rows = Math.min(Math.max(1, Math.floor(limit)), 20);
  const params = new URLSearchParams({
    q: query,
    limit: String(rows),
    offset: "0",
  });
  return `${METMUSEUM_SEARCH_API_URL}?${params.toString()}`;
}

export function buildMetMuseumObjectUrl(objectId: number | string): string {
  const id = String(objectId).trim();
  if (!/^\d+$/.test(id)) {
    throw new Error(`Met Museum object id must be numeric (got ${objectId})`);
  }
  return `${METMUSEUM_OBJECT_API_URL}/${id}`;
}

export function mapMetMuseumObjectToCandidateFields(
  object: MetMuseumObject,
  query: string,
): MetMuseumCandidateFields | null {
  const objectId = object.objectID;
  if (objectId == null || !Number.isFinite(Number(objectId))) return null;
  const title = String(object.title ?? "").trim();
  if (!title) return null;

  const recordId = String(objectId);
  const pageUrl =
    String(object.objectURL ?? "").trim() ||
    `https://www.metmuseum.org/art/collection/search/${recordId}`;
  const objectDate = String(object.objectDate ?? "").trim() || "undated";
  const accession = String(object.accessionNumber ?? "").trim();
  const department = String(object.department ?? "").trim();
  const medium = String(object.medium ?? "").trim();
  const credit = String(object.creditLine ?? "").trim();
  const artist = String(object.artistDisplayName ?? "").trim();
  const repository = String(object.repository ?? "").trim() || "Metropolitan Museum of Art";
  const publicDomainFlag = object.isPublicDomain === true ? "true" : object.isPublicDomain === false ? "false" : "unknown";
  const primaryImage = String(object.primaryImage ?? "").trim();
  const primaryImageSmall = String(object.primaryImageSmall ?? "").trim();
  const imageUrl = /^https?:\/\//i.test(primaryImage)
    ? primaryImage
    : /^https?:\/\//i.test(primaryImageSmall)
      ? primaryImageSmall
      : undefined;

  return {
    title,
    sourceType: "museum",
    sourceName: "Metropolitan Museum of Art",
    sourceOwner: repository,
    sourceDomain: METMUSEUM_SOURCE_DOMAIN,
    sourceUrl: pageUrl,
    summary: `${title} (${objectDate}). Met Museum object ${recordId}.`,
    dateOrPeriod: objectDate,
    contentType: "photo",
    provenanceNotes: [
      `Met Museum Collection API discovery for query "${query}".`,
      `Object ${recordId}${accession ? ` (accession ${accession})` : ""}.`,
      `Department: ${department || "none"}.`,
      `Medium: ${medium || "none"}.`,
      `Artist: ${artist || "none"}.`,
      `Credit: ${credit || "none"}.`,
      `API isPublicDomain flag: ${publicDomainFlag} (flag only; not an LGFC rights conclusion).`,
      "Search via /public/collection/v1.1/search; object metadata via /public/collection/v1/objects/<id>.",
      "No LGFC rights conclusion.",
    ].join(" "),
    sourceRecordId: recordId,
    sourceCitation: `Metropolitan Museum of Art object ${recordId}${accession ? ` (${accession})` : ""}`,
    rightsStatus: "unknown",
    rightsEvidence: {
      evidence_type: "other",
      evidence_text:
        "Met Museum Collection API metadata only. The isPublicDomain flag is recorded as-is and is not an LGFC rights conclusion. No LGFC rights conclusion.",
      evidence_url: pageUrl,
    },
    originalFileUrl: imageUrl,
  };
}

function isRetryable(error: unknown): boolean {
  if (error instanceof MetMuseumHttpError) return error.status === 429 || error.status >= 500;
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

async function fetchJson(url: string, fetchImpl: FetchLike, delay: (ms: number) => Promise<void>): Promise<unknown> {
  return withRetry(async () => {
    const response = await fetchImpl(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": METMUSEUM_USER_AGENT,
      },
    });
    if (!response.ok) throw new MetMuseumHttpError(url, response.status);
    return response.json();
  }, delay);
}

/** Search page size: over-fetch so 404/empty objects can be skipped while still filling `limit`. */
export function metMuseumSearchPageSize(limit: number): number {
  const want = Math.max(1, Math.floor(limit));
  return Math.min(20, Math.max(want, want * 4));
}

export async function fetchMetMuseumObjectIds(
  query: string,
  limit: number,
  fetchImpl: FetchLike = fetch,
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<number[]> {
  const pageSize = metMuseumSearchPageSize(limit);
  const url = buildMetMuseumSearchUrl(query, pageSize);
  const body = (await fetchJson(url, fetchImpl, delay)) as { objectIDs?: unknown };
  const ids = Array.isArray(body.objectIDs) ? body.objectIDs : [];
  const numeric = ids
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id) && id > 0)
    .slice(0, pageSize);
  return numeric;
}

export async function fetchMetMuseumObject(
  objectId: number,
  fetchImpl: FetchLike = fetch,
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<MetMuseumObject | null> {
  const url = buildMetMuseumObjectUrl(objectId);
  try {
    const body = (await fetchJson(url, fetchImpl, delay)) as MetMuseumObject;
    if (body?.objectID == null) return null;
    return body;
  } catch (error) {
    if (error instanceof MetMuseumHttpError && (error.status === 404 || error.status === 400)) {
      return null;
    }
    throw error;
  }
}

export async function fetchMetMuseumCandidatesForQuery(
  query: string,
  limit: number,
  fetchImpl: FetchLike = fetch,
  delay: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<MetMuseumCandidateFields[]> {
  const ids = await fetchMetMuseumObjectIds(query, limit, fetchImpl, delay);
  const out: MetMuseumCandidateFields[] = [];
  for (const id of ids) {
    if (out.length >= limit) break;
    const object = await fetchMetMuseumObject(id, fetchImpl, delay);
    if (!object) continue;
    const fields = mapMetMuseumObjectToCandidateFields(object, query);
    if (fields) out.push(fields);
  }
  return out;
}
