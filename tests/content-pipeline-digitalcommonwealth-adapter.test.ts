import { describe, expect, it, vi } from "vitest";
import {
  DIGITAL_COMMONWEALTH_SEARCH_URL,
  DIGITAL_COMMONWEALTH_SOURCE_DOMAIN,
  DigitalCommonwealthHttpError,
  buildDigitalCommonwealthSearchUrl,
  contentTypeFromGenre,
  fetchDigitalCommonwealthItems,
  mapDigitalCommonwealthItemToCandidateFields,
} from "../functions/_lib/content-pipeline-digitalcommonwealth-adapter";

describe("content-pipeline-digitalcommonwealth-adapter", () => {
  it("builds Blacklight search.json URLs with q and per_page", () => {
    const url = buildDigitalCommonwealthSearchUrl("lou gehrig", 5);
    expect(url.startsWith(`${DIGITAL_COMMONWEALTH_SEARCH_URL}?`)).toBe(true);
    expect(url).toContain("q=lou+gehrig");
    expect(url).toContain("per_page=5");
  });

  it("maps genre to contentType", () => {
    expect(contentTypeFromGenre("Photographs")).toBe("photo");
    expect(contentTypeFromGenre("Newspapers")).toBe("article");
    expect(contentTypeFromGenre("Maps")).toBe("other");
  });

  it("maps a search item with rights_ss/license_ss as evidence only", () => {
    const mapped = mapDigitalCommonwealthItemToCandidateFields(
      {
        id: "commonwealth:abc123",
        attributes: {
          title_info_primary_tsi: "Lou Gehrig scrapbook page",
          date_tsim: "1939",
          name_tsim: ["Unknown photographer"],
          institution_name_ssi: "Boston Public Library",
          identifier_uri_ss: "https://www.digitalcommonwealth.org/search/commonwealth:abc123",
          genre_basic_ssim: ["Photographs"],
          note_tsim: ["Baseball scrapbook"],
          rights_ss: "No known copyright restrictions.",
          license_ss: "http://example.test/license",
        },
      },
      "lou gehrig",
    );
    expect(mapped).not.toBeNull();
    expect(mapped!.sourceDomain).toBe(DIGITAL_COMMONWEALTH_SOURCE_DOMAIN);
    expect(mapped!.sourceName).toBe("Digital Commonwealth");
    expect(mapped!.sourceType).toBe("archive");
    expect(mapped!.contentType).toBe("photo");
    expect(mapped!.rightsStatus).toBe("unknown");
    expect(mapped!.rightsEvidence.evidence_text).toContain("rights_ss: No known copyright restrictions.");
    expect(mapped!.rightsEvidence.evidence_text).toContain("license_ss: http://example.test/license");
    expect(mapped!.rightsEvidence.evidence_text).toContain("not an LGFC clearance");
    expect(mapped!.provenanceNotes).toContain("No LGFC rights conclusion");
  });

  it("returns null when item has no id", () => {
    expect(mapDigitalCommonwealthItemToCandidateFields({ attributes: { title_info_primary_tsi: "x" } }, "q")).toBeNull();
  });

  it("fetches JSON data with retries on 503", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: "commonwealth:ok1",
              attributes: {
                title_info_primary_tsi: "Gehrig photo",
                date_tsim: "1927",
                identifier_uri_ss: "https://www.digitalcommonwealth.org/search/commonwealth:ok1",
              },
            },
          ],
        }),
      });
    const delay = vi.fn().mockResolvedValue(undefined);
    const items = await fetchDigitalCommonwealthItems("lou gehrig", 3, fetchImpl, delay);
    expect(items).toHaveLength(1);
    expect(items[0]?.id).toBe("commonwealth:ok1");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(delay).toHaveBeenCalledTimes(1);
  });

  it("throws DigitalCommonwealthHttpError on non-retryable 404", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
    await expect(fetchDigitalCommonwealthItems("lou gehrig", 1, fetchImpl)).rejects.toBeInstanceOf(
      DigitalCommonwealthHttpError,
    );
  });
});
