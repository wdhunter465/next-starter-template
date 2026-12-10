import { describe, expect, it } from "vitest";

import {
  MetMuseumHttpError,
  buildMetMuseumObjectUrl,
  buildMetMuseumSearchUrl,
  fetchMetMuseumCandidatesForQuery,
  fetchMetMuseumObjectIds,
  mapMetMuseumObjectToCandidateFields,
  metMuseumSearchPageSize,
} from "../functions/_lib/content-pipeline-metmuseum-adapter";

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("buildMetMuseumSearchUrl (#5955)", () => {
  it("targets Collection API v1.1 search with limit and offset", () => {
    const url = new URL(buildMetMuseumSearchUrl("Lou Gehrig", 5));
    expect(url.origin + url.pathname).toBe(
      "https://collectionapi.metmuseum.org/public/collection/v1.1/search",
    );
    expect(url.searchParams.get("q")).toBe("Lou Gehrig");
    expect(url.searchParams.get("limit")).toBe("5");
    expect(url.searchParams.get("offset")).toBe("0");
  });

  it("caps limit at 20", () => {
    const url = new URL(buildMetMuseumSearchUrl("Lou Gehrig", 500));
    expect(url.searchParams.get("limit")).toBe("20");
  });
});

describe("buildMetMuseumObjectUrl (#5955)", () => {
  it("builds the objects path for a numeric id", () => {
    expect(buildMetMuseumObjectUrl(748123)).toBe(
      "https://collectionapi.metmuseum.org/public/collection/v1/objects/748123",
    );
  });

  it("rejects non-numeric ids", () => {
    expect(() => buildMetMuseumObjectUrl("abc")).toThrow(/numeric/);
  });
});

describe("mapMetMuseumObjectToCandidateFields (#5955)", () => {
  it("maps a Gehrig baseball card with unknown rights and no conclusion", () => {
    const fields = mapMetMuseumObjectToCandidateFields(
      {
        objectID: 748123,
        title: "Lou Gehrig, New York, American League, Baseball card (W553)",
        objectURL: "https://www.metmuseum.org/art/collection/search/748123",
        objectDate: "1929",
        accessionNumber: "63.350.536.553.89",
        department: "Drawings and Prints",
        medium: "Commercial photolithograph tinted pink",
        creditLine: "The Jefferson R. Burdick Collection, Gift of Jefferson R. Burdick",
        isPublicDomain: false,
        repository: "Metropolitan Museum of Art, New York, NY",
      },
      "Lou Gehrig",
    );
    expect(fields).not.toBeNull();
    expect(fields?.sourceDomain).toBe("metmuseum.org");
    expect(fields?.sourceRecordId).toBe("748123");
    expect(fields?.sourceUrl).toContain("748123");
    expect(fields?.dateOrPeriod).toBe("1929");
    expect(fields?.rightsStatus).toBe("unknown");
    expect(fields?.rightsEvidence.evidence_text).toContain("No LGFC rights conclusion");
    expect(fields?.provenanceNotes).toContain("isPublicDomain flag: false");
  });

  it("drops objects without a title", () => {
    expect(mapMetMuseumObjectToCandidateFields({ objectID: 1, title: "  " }, "q")).toBeNull();
  });

  it("drops objects without an id", () => {
    expect(mapMetMuseumObjectToCandidateFields({ title: "x" }, "q")).toBeNull();
  });
});

describe("metMuseumSearchPageSize (#5955)", () => {
  it("over-fetches up to 20 so skipped objects can still fill limit", () => {
    expect(metMuseumSearchPageSize(3)).toBe(12);
    expect(metMuseumSearchPageSize(10)).toBe(20);
  });
});

describe("fetchMetMuseumObjectIds (#5955)", () => {
  it("returns numeric ids from a fixture search response", async () => {
    const ids = await fetchMetMuseumObjectIds("Lou Gehrig", 3, async (input) => {
      const url = new URL(String(input));
      expect(url.searchParams.get("limit")).toBe("12");
      return jsonResponse(200, { total: 23, objectIDs: [748123, 747616, "nope", 824842] });
    });
    expect(ids).toEqual([748123, 747616, 824842]);
  });

  it("retries a 503 then succeeds", async () => {
    let calls = 0;
    const delays: number[] = [];
    const ids = await fetchMetMuseumObjectIds(
      "Lou Gehrig",
      1,
      async () => {
        calls += 1;
        if (calls === 1) return jsonResponse(503, { error: "busy" });
        return jsonResponse(200, { objectIDs: [748123] });
      },
      async (ms) => {
        delays.push(ms);
      },
    );
    expect(calls).toBe(2);
    expect(delays).toEqual([500]);
    expect(ids).toEqual([748123]);
  });

  it("surfaces HTTP errors", async () => {
    await expect(
      fetchMetMuseumObjectIds("Lou Gehrig", 1, async () => jsonResponse(400, { error: "bad" }), async () => {}),
    ).rejects.toBeInstanceOf(MetMuseumHttpError);
  });
});

describe("fetchMetMuseumCandidatesForQuery (#5955)", () => {
  it("searches then maps objects; skips invalid object payloads and keeps filling", async () => {
    const fields = await fetchMetMuseumCandidatesForQuery(
      "Lou Gehrig",
      2,
      async (input) => {
        const url = String(input);
        if (url.includes("/v1.1/search")) {
          return jsonResponse(200, { objectIDs: [999001, 748123, 747616] });
        }
        if (url.endsWith("/748123")) {
          return jsonResponse(200, {
            objectID: 748123,
            title: "Lou Gehrig baseball card",
            objectURL: "https://www.metmuseum.org/art/collection/search/748123",
            objectDate: "1929",
            isPublicDomain: false,
          });
        }
        if (url.endsWith("/747616")) {
          return jsonResponse(200, {
            objectID: 747616,
            title: "Lou Gehrig from the Baseball Players photo series (W502)",
            objectURL: "https://www.metmuseum.org/art/collection/search/747616",
            objectDate: "1928",
            isPublicDomain: false,
          });
        }
        return jsonResponse(404, { message: "Not a valid object" });
      },
      async () => {},
    );
    expect(fields).toHaveLength(2);
    expect(fields.map((f) => f.sourceRecordId)).toEqual(["748123", "747616"]);
  });
});
