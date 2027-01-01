---
Doc Type: Reference
Audience: Product Authority, Operations, and implementation agents
Authority Level: Controlled
Owns: The design of the content staging table: which archive assets (story ids, photo ids) each social post and each piece of website content uses, how rows are staged 24 hours ahead, previewed, paired as drafts and tracked
Does Not Own: The daily post queue (data/social-post-queue.json and social-daily-post-automation-design.md); rights decisions (lou-gehrig-rights-privacy-publication-review.md); story loading (docs/how-to/ops/load-a-story-batch.md); approval of any row
Canonical Reference: /docs/reference/operations/social-daily-post-automation-design.md
Related Issues: #6431, #6429, #6424, #5143, #5774
Last Reviewed: 2027-01-01
---

# Content staging table (design objective, Product Authority, 2027-01-01)

## Objective

A table defines which archive assets are used in each social post and in the website content. Each row is pulled to build the next day's content, so everything is **staged at least 24 hours ahead**. The rows are data files keyed by the story and photo ids (the 9000 series). Product Authority can **preview** posts and website content before anything is published, and can create **drafts** to decide which assets to pair (a story with its ideal supporting pictures).

## What exists today

- Social: `data/social-post-queue.json` (143 posts to 2027-03-31) names a photo per post by `photo_id`; the posting workflows read it. There is no story reference, no preview and no draft state.
- Website: the fan club edition is built by rule (`pickLeadStory`, the 14-day cooldown); stories are loaded as drafts and published by a separate approval. Nothing lets a person say "this story with these pictures on this day".
- IDs: `data/content-plan/id-plan.json` (#6429) lists every story id and the photo id series.

## The table (phase 1, built in #6431)

File: `data/content-plan/staging-table.json`. One row per use of assets on one channel on one date.

| Field | Meaning |
| --- | --- |
| `row_id` | Unique, for example `2027-01-03-facebook` |
| `publish_date`, `channel` | Date and `social:x / facebook / instagram / pinterest` or `website:club_home.<zone> / website:library` |
| `post_id` | Social only: the queue post that supplies the text, so text is never copied and cannot drift |
| `story_id` | A story in the id plan, or null |
| `photo_ids` | One or more photo ids (a social row has exactly the queue photo) |
| `status` | `draft` (pairing proposal) , `staged`, `approved`, `published` |
| `staged_at`, `staged_evidence` | When and how it became staged |
| `pairing_note`, `proposed_by`, `approved_by` | Why the pairing, who proposed it, who approved it |

Rules enforced by `scripts/ops/staging-table-lib.mjs` (run with `node scripts/ops/staging-preview.mjs --check`):

1. A `staged` or `approved` row has `staged_at` at least 24 hours before its publish time, and not in the future.
2. Story and photo ids exist in the id plan; photos are in the 2027 pool, the cleared list or a planned link; held photos are refused.
3. Only a **published** story may be staged. A draft story can appear in a `draft` row only.
4. A story whose approved use is Website Only (the Eig excerpts) cannot be on a social row.
5. A social row matches the reviewed queue: same date, same photo, platform planned in the queue.
6. `approved` needs `approved_by`; a `draft` carries none. Approval stays with Product Authority or the CMO holder; this file records it and grants nothing.

## Preview (phase 1)

`node scripts/ops/staging-preview.mjs --date 2027-01-03 --out preview.html` builds a static page for one date: each row as it would be published (queue text and alt text, story text and credit line, photo ids, the image route), the rule warnings, and a banner "nothing here is published or sent". Photos appear as ids plus the social image route; showing the image itself for a pairing needs an admin preview route (phase 3).

## Drafts and pairing (phase 1 and 3)

A `draft` row proposes a pairing. Today a person edits the table in a pull request. Seed drafts: the Commerce Courier story (9465) with its four page scans (9783 to 9786), and the farewell-speech story (9402) with the photo queued for 2027-01-05 (9575). Phase 3 adds an admin screen: pick a story, see suggested photos ranked by rights and era, save a draft row.

## Phases

| Phase | Deliverable | Needs |
| --- | --- | --- |
| 1 (#6431) | Table, validator, preview, seed rows, tests | Merge of #6429 |
| 2 | A scheduled workflow at T-24h: validate tomorrow's rows, fail and open an Operations Issue on a rule failure, attach the preview as a run artifact, and stage the rows for the posting and edition jobs to read | Go from Product Authority; the posting jobs read rows, not the queue |
| 3 | Admin pairing and preview screen backed by D1 (a `content_staging` table) so rows are not edited by pull request | A D1 migration Go; decision on where rows live |
| 4 | Tracking: each row's outcome (ledger row, edition placement) written back to the row's `published` state | Phases 2 and 3 |

## No parallel paths (rule for every phase)

The table must replace a path, never sit beside one. Two sources for "what goes out tomorrow" is how dead code and silent drift start.

- **Social.** The queue keeps the text, alt text, sources and footer of each post (it is the reviewed copy). The table decides the *pairing and the date*. In phase 2 the posting and dry-run jobs stop selecting posts from the queue by date and read the table's rows instead, and that same pull request deletes the queue-by-date selection (`selectFacebookPosts` and its X, Pinterest and hand-off equivalents). Until that pull request, the table is checked against the queue and changes nothing.
- **Website.** A staged `website:club_home.*` row is read by the existing pin mechanism (`content_inventory_club_home_pins`); no second way to force a story into a zone is added. Rule-based selection (`pickLeadStory`) stays as the fallback for zones with no staged row.
- **Preview.** One preview builder (`buildPreview`) serves the command line, the workflow artifact and the admin screen; the admin screen calls it rather than reimplementing it.
- **Each phase's pull request lists what it removes** as well as what it adds. A phase that leaves the old path in place is not finished.

## After publishing (tracking)

Social: `social_post_ledger`, `social_post_evidence`, the `social-audit` branch and the archive row, all keyed by the queue post id that the row names. Website: the edition placement snapshot (`content_inventory_club_home_edition_placements`) and the `review_notes` marker. The staging row ties the plan to these records by `post_id`, `story_id` and `photo_ids`.

## Open decisions for Product Authority

1. **Rows in a file or in D1.** Recommendation: file in the repository for phases 1 and 2 (reviewed by pull request, like the queue), D1 only when the admin screen (phase 3) needs it.
2. **Who stages.** Recommendation: a row becomes `staged` when its pull request merges, and `approved` only when Product Authority or a CMO holder names themselves in `approved_by`.
3. **Website rows and the automatic edition.** Recommendation: a staged `website:club_home.*` row acts as a pin for its date, using the existing pinning tables, and the edition fills the remaining zones by rule.
4. **Reserved ids.** D1 assigns ids at insert, so ids cannot be reserved. A story is planned by tag until it loads; the id plan records its id afterward.
