import { describe, expect, it } from "vitest";

import {
  CrossrefHttpError,
  buildCrossrefWorksSearchUrl,
  fetchCrossrefCandidatesForQuery,
  mapCrossrefWorkToCandidateFields,
} from "../functions/_lib/content-pipeline-crossref-adapter";

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("buildCrossrefWorksSearchUrl (#5853)", () => {
  it("targets the Works API with query, rows, and select", () => {
    const url = new URL(buildCrossrefWorksSearchUrl("Lou Gehrig", 5));
    expect(url.origin + url.pathname).toBe("https://api.crossref.org/works");
    expect(url.searchParams.get("query")).toBe("Lou Gehrig");
    expect(url.searchParams.get("rows")).toBe("5");
    expect(url.searchParams.get("select")).toContain("DOI");
  });

  it("caps rows at 20", () => {
    const url = new URL(buildCrossrefWorksSearchUrl("Lou Gehrig", 500));
    expect(url.searchParams.get("rows")).toBe("20");
  });
});

describe("mapCrossrefWorkToCandidateFields (#5853)", () => {
  it("maps a work with unknown rights and no conclusion", () => {
    const fields = mapCrossrefWorkToCandidateFields(
      {
        DOI: "10.1093/oed/3631180349",
        title: ["Lou Gehrig, n."],
        URL: "https://doi.org/10.1093/oed/3631180349",
        publisher: "Oxford University Press",
        type: "entry",
        issued: { "date-parts": [[2023]] },
        license: [{ URL: "https://creativecommons.org/licenses/by-nc/4.0/" }],
      },
      "Lou Gehrig",
    );
    expect(fields).not.toBeNull();
    expect(fields?.sourceDomain).toBe("crossref.org");
    expect(fields?.sourceRecordId).toBe("10.1093/oed/3631180349");
    expect(fields?.dateOrPeriod).toBe("2023");
    expect(fields?.rightsStatus).toBe("unknown");
    expect(fields?.rightsEvidence.evidence_text).toContain("creativecommons.org");
    expect(fields?.rightsEvidence.evidence_text).toContain("not an LGFC rights conclusion");
  });

  it("records missing license without concluding rights", () => {
    const fields = mapCrossrefWorkToCandidateFields(
      {
        DOI: "10.1000/example",
        title: ["Example"],
        URL: "https://doi.org/10.1000/example",
      },
      "q",
    );
    expect(fields?.rightsEvidence.evidence_text).toContain("No license URL");
  });

  it("drops works without DOI or title", () => {
    expect(mapCrossrefWorkToCandidateFields({ title: ["x"] }, "q")).toBeNull();
    expect(mapCrossrefWorkToCandidateFields({ DOI: "10.1/x", title: ["  "] }, "q")).toBeNull();
  });
});

describe("fetchCrossrefCandidatesForQuery (#5853)", () => {
  it("maps fixture Works items through the polite User-Agent", async () => {
    const rows = await fetchCrossrefCandidatesForQuery("Lou Gehrig", 2, async (input, init) => {
      expect(String(input)).toContain("api.crossref.org/works");
      expect(init?.headers).toMatchObject({
        Accept: "application/json",
      });
      const headers = init?.headers as Record<string, string>;
      expect(headers["User-Agent"]).toContain("LGFC-Gehrig-Content-Discovery");
      return jsonResponse(200, {
        message: {
          items: [
            {
              DOI: "10.1000/a",
              title: ["A"],
              URL: "https://doi.org/10.1000/a",
              issued: { "date-parts": [[1927]] },
            },
            {
              DOI: "10.1000/b",
              title: ["B"],
              URL: "https://doi.org/10.1000/b",
            },
          ],
        },
      });
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]?.sourceRecordId).toBe("10.1000/a");
    expect(rows[0]?.dateOrPeriod).toBe("1927");
  });

  it("surfaces HTTP errors", async () => {
    await expect(
      fetchCrossrefCandidatesForQuery("q", 1, async () => jsonResponse(503, {})),
    ).rejects.toBeInstanceOf(CrossrefHttpError);
  });
});
