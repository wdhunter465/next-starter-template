import { describe, expect, it, vi } from "vitest";
import {
  SABR_SEARCH_URL,
  SABR_SOURCE_DOMAIN,
  SabrHttpError,
  buildSabrSearchUrl,
  contentTypeFromSubtype,
  fetchSabrSearchHits,
  mapSabrSearchHitToCandidateFields,
} from "../functions/_lib/content-pipeline-sabr-adapter";

describe("content-pipeline-sabr-adapter", () => {
  it("builds WordPress REST search URLs with search and per_page", () => {
    const url = buildSabrSearchUrl("lou gehrig", 5);
    expect(url.startsWith(`${SABR_SEARCH_URL}?`)).toBe(true);
    expect(url).toContain("search=lou+gehrig");
    expect(url).toContain("per_page=5");
  });

  it("maps subtype to contentType", () => {
    expect(contentTypeFromSubtype("sabr-rucker-archive")).toBe("photo");
    expect(contentTypeFromSubtype("post")).toBe("article");
    expect(contentTypeFromSubtype("page")).toBe("other");
  });

  it("maps a search hit with permission-needed evidence only", () => {
    const mapped = mapSabrSearchHitToCandidateFields(
      {
        id: 112629,
        title: "Lou Gehrig Pennant",
        url: "https://sabr.org/sabr-rucker-archive/gehrilo01_24/",
        type: "post",
        subtype: "sabr-rucker-archive",
      },
      "lou gehrig",
    );
    expect(mapped).not.toBeNull();
    expect(mapped!.sourceDomain).toBe(SABR_SOURCE_DOMAIN);
    expect(mapped!.sourceName).toBe("SABR");
    expect(mapped!.sourceType).toBe("archive");
    expect(mapped!.contentType).toBe("photo");
    expect(mapped!.rightsStatus).toBe("unknown");
    expect(mapped!.rightsEvidence.evidence_text).toContain("no machine-readable license");
    expect(mapped!.rightsEvidence.evidence_text).toContain("not an LGFC clearance");
    expect(mapped!.provenanceNotes).toContain("No LGFC rights conclusion");
  });

  it("returns null when hit lacks id or url", () => {
    expect(mapSabrSearchHitToCandidateFields({ title: "x", url: "https://sabr.org/x" }, "q")).toBeNull();
    expect(mapSabrSearchHitToCandidateFields({ id: 1, title: "x" }, "q")).toBeNull();
  });

  it("fetches JSON with retries on 503", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 1,
            title: "Lou Gehrig",
            url: "https://sabr.org/bioproj/person/lou-gehrig/",
            subtype: "post",
          },
        ],
      });
    const delay = vi.fn().mockResolvedValue(undefined);
    const hits = await fetchSabrSearchHits("lou gehrig", 3, fetchImpl, delay);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.id).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(delay).toHaveBeenCalledTimes(1);
  });

  it("throws SabrHttpError on non-retryable 404", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
    await expect(fetchSabrSearchHits("lou gehrig", 1, fetchImpl)).rejects.toBeInstanceOf(SabrHttpError);
  });
});
