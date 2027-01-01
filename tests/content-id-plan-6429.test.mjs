import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const plan = JSON.parse(fs.readFileSync("data/content-plan/id-plan.json", "utf8"));

describe("content id plan (#6429)", () => {
  it("has unique story ids and tags", () => {
    const ids = plan.stories.map((s) => s.story_id);
    const tags = plan.stories.map((s) => s.tag);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(tags).size).toBe(tags.length);
  });

  it("finds every planned tag in its source batch file", () => {
    for (const s of plan.stories) {
      if (!s.source.startsWith("data/stories/")) continue;
      const batch = JSON.parse(fs.readFileSync(path.resolve(s.source), "utf8"));
      expect(batch.stories.map((x) => x.tag), `${s.tag} in ${s.source}`).toContain(s.tag);
    }
  });

  it("points every parent at a planned story", () => {
    const ids = new Set(plan.stories.map((s) => s.story_id));
    for (const s of plan.stories) {
      if (s.parent_story_id !== undefined) expect(ids.has(s.parent_story_id), s.tag).toBe(true);
    }
  });

  it("keeps Jonathan Eig excerpts off social", () => {
    for (const s of plan.stories.filter((x) => x.tag.includes("eig-prologue"))) {
      expect(s.channels.social, s.tag).toBe("website_only_no_social");
    }
  });

  it("keeps draft stories out of the published sections", () => {
    for (const s of plan.stories.filter((x) => x.status === "draft")) {
      expect(s.channels.website, s.tag).toBe("library_only_until_approved");
    }
  });

  it("links photos only to planned stories", () => {
    const ids = new Set(plan.stories.map((s) => s.story_id));
    for (const l of plan.photo_links) expect(ids.has(l.story_id)).toBe(true);
  });
});
