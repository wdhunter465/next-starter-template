import { describe, it, expect } from "vitest";
import { buildPreview, loadContext, validateStagingTable } from "../scripts/ops/staging-table-lib.mjs";

const fresh = () => structuredClone(loadContext("."));
const NOW = new Date("2027-01-01T21:00:00Z");
const row = (ctx, id) => ctx.table.rows.find((r) => r.row_id === id);

describe("staging table (#6431)", () => {
  it("passes on the seed table", () => {
    expect(validateStagingTable(fresh(), NOW)).toEqual([]);
  });

  it("refuses a row staged less than 24 hours before publish time", () => {
    const c = fresh();
    row(c, "2027-01-09-x").staged_at = "2027-01-09T08:00:00-05:00";
    expect(validateStagingTable(c, new Date("2027-01-09T14:00:00Z")).join("|")).toMatch(/2027-01-09-x: staged_at must be at least 24 hours/);
  });

  it("refuses a staged row without staged_at", () => {
    const c = fresh();
    delete row(c, "2027-01-03-x").staged_at;
    expect(validateStagingTable(c, NOW).join("|")).toMatch(/need staged_at/);
  });

  it("refuses to stage a draft (unapproved) story", () => {
    const c = fresh();
    const r = row(c, "2027-01-10-website-courier-draft");
    r.status = "staged";
    r.staged_at = "2026-12-31T10:00:00-05:00";
    expect(validateStagingTable(c, NOW).join("|")).toMatch(/story 9465 is draft/);
  });

  it("keeps Website Only stories (Eig) off social", () => {
    const c = fresh();
    row(c, "2027-01-03-x").story_id = 9424;
    expect(validateStagingTable(c, NOW).join("|")).toMatch(/Website Only/);
  });

  it("refuses held photos, unknown photos and unknown stories", () => {
    const c = fresh();
    const r = row(c, "2027-01-10-website-courier-draft");
    r.photo_ids = [856, 5];
    r.story_id = 1234;
    const out = validateStagingTable(c, NOW).join("|");
    expect(out).toMatch(/photo 856 is held/);
    expect(out).toMatch(/photo 5 is not in/);
    expect(out).toMatch(/story_id 1234 is not in the id plan/);
  });

  it("makes social rows match the reviewed queue", () => {
    const c = fresh();
    row(c, "2027-01-03-x").photo_ids = [9572];
    row(c, "2027-01-04-facebook").post_id = "2027-01-99-daily";
    const out = validateStagingTable(c, NOW).join("|");
    expect(out).toMatch(/social photo must equal the queue photo_id/);
    expect(out).toMatch(/need a post_id in data\/social-post-queue.json/);
  });

  it("needs approved_by on approved rows and none on drafts", () => {
    const c = fresh();
    row(c, "2027-01-03-x").status = "approved";
    row(c, "2027-01-10-website-courier-draft").approved_by = "someone";
    const out = validateStagingTable(c, NOW).join("|");
    expect(out).toMatch(/approved rows need approved_by/);
    expect(out).toMatch(/draft row cannot carry approved_by/);
  });

  it("renders a preview with the banner, the queue text and the draft pairing", () => {
    const c = fresh();
    const social = buildPreview(c, "2027-01-03", { now: NOW });
    expect(social).toMatch(/nothing here is published or sent/);
    expect(social).toMatch(/social:facebook/);
    const courier = buildPreview(c, "2027-01-10", { now: NOW });
    expect(courier).toMatch(/Commerce Courier/);
    expect(courier).toMatch(/photo 9783, photo 9784, photo 9785, photo 9786/);
  });
});
