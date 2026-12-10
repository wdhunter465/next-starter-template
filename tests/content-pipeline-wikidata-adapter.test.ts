import { describe, expect, it } from "vitest";

import {
  WikidataHttpError,
  buildWikidataSearchUrl,
  fetchWikidataSearchHits,
  mapWikidataSearchHitToCandidateFields,
} from "../functions/_lib/content-pipeline-wikidata-adapter";

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("buildWikidataSearchUrl (#5853)", () => {
  it("asks wbsearchentities for English items", () => {
    const url = new URL(buildWikidataSearchUrl("Lou Gehrig", 5));
    expect(url.origin + url.pathname).toBe("https://www.wikidata.org/w/api.php");
    expect(url.searchParams.get("action")).toBe("wbsearchentities");
    expect(url.searchParams.get("search")).toBe("Lou Gehrig");
    expect(url.searchParams.get("limit")).toBe("5");
    expect(url.searchParams.get("language")).toBe("en");
  });

  it("caps limit at 50", () => {
    const url = new URL(buildWikidataSearchUrl("Lou Gehrig", 500));
    expect(url.searchParams.get("limit")).toBe("50");
  });
});

describe("mapWikidataSearchHitToCandidateFields (#5853)", () => {
  it("maps a Q-id hit with unknown rights and no conclusion", () => {
    const fields = mapWikidataSearchHitToCandidateFields(
      {
        id: "Q357444",
        label: "Lou Gehrig",
        description: "American baseball player (1903–1941)",
        concepturi: "http://www.wikidata.org/entity/Q357444",
      },
      "Lou Gehrig",
    );
    expect(fields).not.toBeNull();
    expect(fields?.sourceDomain).toBe("wikidata.org");
    expect(fields?.sourceRecordId).toBe("Q357444");
    expect(fields?.sourceUrl).toBe("https://www.wikidata.org/wiki/Q357444");
    expect(fields?.rightsStatus).toBe("unknown");
    expect(fields?.rightsEvidence.evidence_text).toContain("No LGFC rights conclusion");
  });

  it("drops hits without a Q-id", () => {
    expect(mapWikidataSearchHitToCandidateFields({ label: "x" }, "q")).toBeNull();
  });
});

describe("fetchWikidataSearchHits (#5853)", () => {
  it("returns search hits from a fixture response", async () => {
    const hits = await fetchWikidataSearchHits("Lou Gehrig", 3, async () =>
      jsonResponse(200, {
        search: [{ id: "Q357444", label: "Lou Gehrig", description: "player" }],
      }),
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]?.id).toBe("Q357444");
  });

  it("retries a 503 then succeeds", async () => {
    let calls = 0;
    const delays: number[] = [];
    const hits = await fetchWikidataSearchHits(
      "Lou Gehrig",
      1,
      async () => {
        calls += 1;
        if (calls === 1) return jsonResponse(503, { error: "busy" });
        return jsonResponse(200, { search: [{ id: "Q357444", label: "Lou Gehrig" }] });
      },
      async (ms) => {
        delays.push(ms);
      },
    );
    expect(calls).toBe(2);
    expect(delays).toEqual([500]);
    expect(hits[0]?.id).toBe("Q357444");
  });

  it("surfaces HTTP errors", async () => {
    await expect(
      fetchWikidataSearchHits("Lou Gehrig", 1, async () => jsonResponse(400, { error: "bad" }), async () => {}),
    ).rejects.toBeInstanceOf(WikidataHttpError);
  });
});
