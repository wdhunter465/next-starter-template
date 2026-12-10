import { describe, expect, it } from "vitest";

import {
  HathiTrustHttpError,
  buildHathiTrustBriefUrl,
  fetchHathiTrustCandidatesForQuery,
  fetchHathiTrustQueryResult,
  mapHathiTrustRecordToCandidateFields,
  resolveOclcIdsViaWikidata,
} from "../functions/_lib/content-pipeline-hathitrust-adapter";

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("buildHathiTrustBriefUrl (#5853)", () => {
  it("joins OCLC ids for the Brief API", () => {
    const url = buildHathiTrustBriefUrl(["1752820", "2673275"]);
    expect(url).toBe("https://catalog.hathitrust.org/api/volumes/brief/json/oclc:1752820;oclc:2673275");
  });

  it("rejects an empty id list", () => {
    expect(() => buildHathiTrustBriefUrl([])).toThrow(/at least one OCLC/);
  });
});

describe("mapHathiTrustRecordToCandidateFields (#5853)", () => {
  it("maps a catalog record with verbatim rightsCode evidence", () => {
    const fields = mapHathiTrustRecordToCandidateFields(
      "000060097",
      {
        recordURL: "https://catalog.hathitrust.org/Record/000060097",
        titles: ["Luckiest Man"],
        publishDates: ["2005"],
        oclcs: ["123"],
      },
      [
        {
          orig: "University of Michigan",
          fromRecord: "000060097",
          htid: "mdp.123",
          itemURL: "https://babel.hathitrust.org/cgi/pt?id=mdp.123",
          rightsCode: "pd",
        },
      ],
      "Lou Gehrig",
      "123",
    );
    expect(fields).not.toBeNull();
    expect(fields?.title).toBe("Luckiest Man");
    expect(fields?.sourceDomain).toBe("hathitrust.org");
    expect(fields?.rightsStatus).toBe("unknown");
    expect(fields?.rightsEvidence.evidence_text).toContain("rightsCode(s): pd");
    expect(fields?.provenanceNotes).toContain("Wikidata P243");
  });

  it("drops records without a title", () => {
    expect(
      mapHathiTrustRecordToCandidateFields("1", { titles: [] }, [], "q", "1"),
    ).toBeNull();
  });
});

describe("resolveOclcIdsViaWikidata + fetchHathiTrustCandidatesForQuery (#5853)", () => {
  it("bridges Wikidata P243 into HathiTrust Brief API hits", async () => {
    const fetchImpl = async (input: string) => {
      const url = String(input);
      if (url.includes("wbsearchentities")) {
        return jsonResponse(200, { search: [{ id: "Q357444", label: "Lou Gehrig" }] });
      }
      if (url.includes("wbgetentities")) {
        return jsonResponse(200, {
          entities: {
            Q357444: {
              claims: {
                P243: [{ mainsnak: { datavalue: { value: "1752820" } } }],
              },
            },
          },
        });
      }
      if (url.includes("catalog.hathitrust.org/api/volumes/brief")) {
        return jsonResponse(200, {
          "oclc:1752820": {
            records: {
              "000060097": {
                recordURL: "https://catalog.hathitrust.org/Record/000060097",
                titles: ["Sample volume"],
                publishDates: ["1927"],
              },
            },
            items: [
              {
                orig: "University of California",
                fromRecord: "000060097",
                rightsCode: "pd",
                itemURL: "https://babel.hathitrust.org/cgi/pt?id=uc1.1",
              },
            ],
          },
        });
      }
      throw new Error(`unexpected url ${url}`);
    };

    const oclcs = await resolveOclcIdsViaWikidata("Lou Gehrig", 5, fetchImpl, async () => {});
    expect(oclcs).toEqual(["1752820"]);

    const fields = await fetchHathiTrustCandidatesForQuery("Lou Gehrig", 5, fetchImpl, async () => {});
    expect(fields).toHaveLength(1);
    expect(fields[0]?.sourceRecordId).toBe("000060097");
    expect(fields[0]?.dateOrPeriod).toBe("1927");
  });

  it("returns no candidates when Wikidata yields no OCLC ids", async () => {
    const fetchImpl = async (input: string) => {
      const url = String(input);
      if (url.includes("wbsearchentities")) {
        return jsonResponse(200, { search: [{ id: "Q1", label: "x" }] });
      }
      if (url.includes("wbgetentities")) {
        return jsonResponse(200, { entities: { Q1: { claims: {} } } });
      }
      throw new Error(`unexpected url ${url}`);
    };
    const fields = await fetchHathiTrustCandidatesForQuery("Lou Gehrig", 5, fetchImpl, async () => {});
    expect(fields).toEqual([]);

    const meta = await fetchHathiTrustQueryResult("Lou Gehrig", 5, fetchImpl, async () => {});
    expect(meta).toEqual({
      candidates: [],
      oclcIdsResolved: 0,
      emptyReason: "no_wikidata_p243_oclc",
    });
  });

  it("surfaces Brief API HTTP errors", async () => {
    const fetchImpl = async (input: string) => {
      const url = String(input);
      if (url.includes("wbsearchentities")) {
        return jsonResponse(200, { search: [{ id: "Q357444" }] });
      }
      if (url.includes("wbgetentities")) {
        return jsonResponse(200, {
          entities: { Q357444: { claims: { P243: [{ mainsnak: { datavalue: { value: "1" } } }] } } },
        });
      }
      return jsonResponse(503, { error: "down" });
    };
    await expect(
      fetchHathiTrustCandidatesForQuery("Lou Gehrig", 1, fetchImpl, async () => {}),
    ).rejects.toBeInstanceOf(HathiTrustHttpError);
  });
});
