---
Doc Type: How-to
Audience: Human + AI
Authority Level: Supporting
Owns: How to propose a usable picture for each story with the read-only matcher
Does Not Own: Writing the match to D1 (a separate, gated change that needs a Go) or any rights decision
Canonical Reference: /docs/reference/website/lou-gehrig-rights-privacy-publication-review.md
Related Issues: #5253, #4427, #5244, #5467, #5497, #5774, #5863
Last Reviewed: 2026-12-10
---

# Match a picture to each story

Product Authority decided on 2026-11-14 (#4427) that a story with no picture gets one chosen from its content: a story about Gehrig in 1934 gets a picture from 1934. With no match, a default picture is used and the story is flagged for a better match.

## Steps

1. Export the stories and the pictures to a JSON file shaped `{ "stories": [...], "pictures": [...] }`. Stories carry `id`, `tag`, `title`, `text`, `event_date`. Pictures carry `id`, `title`, `year`, `era`, `people`, `teams`, `tags` and `rights_status` (a missing status counts as `unreviewed`). Read only what the Production data read policy allows, and log the read on the working Issue.
2. Run `node scripts/content-pipeline/match-story-pictures.mjs input.json proposal.json`.
3. Read the proposal. Each row says the picture, the reason (same year, near year, subject words or default) and whether the story is flagged.

## Rules

- Every picture is a candidate except those whose `rights_status` is `blocked` or `copyright_restricted`, which are never proposed (Product Authority, 2026-11-23, #5467). `publication_eligible` and `rights_hold` no longer decide this.
- Among the pictures that fit a story, the best rights rank present wins (#5497): `permission_granted` and `lgfc_owned_confirmed` first, then `public_domain_candidate`, then everything else. A lower rank is used only when no higher-ranked picture fits, so a story still gets a picture. The proposal records the chosen picture's `rights_rank` (1, 2 or 3). Prefer LGFC-owned content. Channel limits from #5774 still bind at publication (for example Website Only vs Social Only); pending permission alone does not keep a usable picture off the proposal.
- The closest year wins, then shared subject words, then the picture used by fewer stories, then the lowest id. The same input gives the same output.
- The script is read-only. Writing the proposal into D1 needs a source Issue, a pull request and an explicit Go, with a dry run first.
