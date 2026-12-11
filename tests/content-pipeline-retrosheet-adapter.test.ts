import { describe, expect, it } from "vitest";

import {
  RETROSHEET_NOTICE,
  RETROSHEET_NOTICE_URL,
  RetrosheetHttpError,
  RetrosheetRobotsBlockedError,
  assertRetrosheetUrlAllowed,
  buildRetrosheetEventZipUrl,
  fetchRetrosheetNotice,
  fetchRetrosheetSeasonCandidates,
  isRetrosheetUrlAllowed,
  mapRetrosheetSeasonToCandidateFields,
  seasonsForRetrosheetQuery,
} from "../functions/_lib/content-pipeline-retrosheet-adapter";

function textResponse(status: number, body: string) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  };
}

describe("Retrosheet robots path gate (#5853)", () => {
  it("allows notice and event zips", () => {
    expect(isRetrosheetUrlAllowed(RETROSHEET_NOTICE_URL)).toBe(true);
    expect(isRetrosheetUrlAllowed(buildRetrosheetEventZipUrl(1927))).toBe(true);
    expect(isRetrosheetUrlAllowed("https://www.retrosheet.org/game.htm")).toBe(true);
  });

  it("blocks boxesetc and gamelogs", () => {
    expect(isRetrosheetUrlAllowed("https://www.retrosheet.org/boxesetc/G/Pgehrl101.htm")).toBe(false);
    expect(isRetrosheetUrlAllowed("https://www.retrosheet.org/gamelogs/gl1927.txt")).toBe(false);
    expect(isRetrosheetUrlAllowed("https://www.retrosheet.org//boxesetc/x")).toBe(false);
    expect(() => assertRetrosheetUrlAllowed("https://www.retrosheet.org/boxesetc/x")).toThrow(
      RetrosheetRobotsBlockedError,
    );
  });
});

describe("seasonsForRetrosheetQuery (#5853)", () => {
  it("uses years named in the query when they are Gehrig seasons", () => {
    expect(seasonsForRetrosheetQuery("Lou Gehrig 1927 and 1939")).toEqual([1927, 1939]);
  });

  it("falls back to the Gehrig season list", () => {
    expect(seasonsForRetrosheetQuery("Lou Gehrig")).toContain(1927);
    expect(seasonsForRetrosheetQuery("Lou Gehrig").length).toBeGreaterThan(10);
  });
});

describe("mapRetrosheetSeasonToCandidateFields (#5853)", () => {
  it("maps a season zip with notice evidence and no rights conclusion", () => {
    const fields = mapRetrosheetSeasonToCandidateFields(1927, "Lou Gehrig", RETROSHEET_NOTICE);
    expect(fields.sourceDomain).toBe("retrosheet.org");
    expect(fields.sourceRecordId).toBe("1927eve");
    expect(fields.sourceUrl).toBe("https://www.retrosheet.org/events/1927eve.zip");
    expect(fields.rightsStatus).toBe("unknown");
    expect(fields.rightsEvidence.evidence_text).toContain("Retrosheet");
    expect(fields.rightsEvidence.evidence_text).toContain("No LGFC rights conclusion");
    expect(fields.rightsEvidence.evidence_url).toBe(RETROSHEET_NOTICE_URL);
  });
});

describe("fetchRetrosheetNotice / fetchRetrosheetSeasonCandidates (#5853)", () => {
  it("returns notice text from a fixture", async () => {
    const notice = await fetchRetrosheetNotice(async () => textResponse(200, `${RETROSHEET_NOTICE}\n`));
    expect(notice).toContain("Retrosheet");
  });

  it("retries a 503 then succeeds", async () => {
    let calls = 0;
    const delays: number[] = [];
    const notice = await fetchRetrosheetNotice(
      async () => {
        calls += 1;
        if (calls === 1) return textResponse(503, "busy");
        return textResponse(200, RETROSHEET_NOTICE);
      },
      async (ms) => {
        delays.push(ms);
      },
    );
    expect(calls).toBe(2);
    expect(delays).toEqual([500]);
    expect(notice).toContain("Retrosheet");
  });

  it("surfaces HTTP errors", async () => {
    await expect(
      fetchRetrosheetNotice(async () => textResponse(404, "missing"), async () => {}),
    ).rejects.toBeInstanceOf(RetrosheetHttpError);
  });

  it("builds capped season candidates with fixture notice", async () => {
    const rows = await fetchRetrosheetSeasonCandidates(
      "Lou Gehrig 1927",
      5,
      async () => textResponse(200, RETROSHEET_NOTICE),
      async () => {},
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sourceRecordId).toBe("1927eve");
  });
});
