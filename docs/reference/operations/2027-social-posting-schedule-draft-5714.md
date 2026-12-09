---
Doc Type: Reference
Audience: Product Authority, Operations, implementation agents
Authority Level: Controlled
Owns: Draft dated posting-schedule rows for the 2027 Lou Gehrig Day / fundraiser / auction / website social campaign (2027-04-01 through 2027-06-10) (#5775 / #5714)
Does Not Own: Publication Go (#4438); live queueing or posting; Zapier/Buffer plan decisions; permanent channel-eligibility mechanism (#5774)
Canonical Reference: /docs/reference/operations/2027-social-campaign-strategy-5714.md
Related Issues: #5775, #5714, #5774, #4438
Last Reviewed: 2026-12-09
---

# 2027 social posting schedule draft (#5775)

## Decision

This page is the human-readable summary of the dated draft rows in `data/social-2027-schedule-draft.json`. **Drafts only.** Nothing here is queued or posted. Publication Go for the 2027 campaign stays with Product Authority (#4438).

Direction carried from Product Authority on #5774 / #5775 (2026-12-09):

- Pending permission stays flagged but does not block a planning row.
- **LGFC-owned content fills rows first**, then other B2 / D1 content.
- Jonathan Eig's *Luckiest Man* content is **website only** — excluded from every social row.
- Cleared photo inventory is sized first; when photos run short, 2027-06-01 and 2027-06-02 hours use text, quote, or graphic-only posts.

## Cadence source

Per-account counts follow the first-draft table in `docs/reference/operations/2027-social-campaign-strategy-5714.md` (including the proposed lower Pinterest cap). Content freeze for Lou Gehrig Day: **2027-05-19**. Auction opens **2027-05-28, 12:00 AM ET**.

## Inventory sizing

| Item | Count / note |
| --- | --- |
| Rights-cleared B2 photo ids (`data/social-post-queue.json`) | 5: 858, 859, 860, 862, 864 |
| Held photo ids (not used) | 856 |
| Photo reuse gap | 4 days |
| Approx. photo slot capacity across the range (≤1 use/photo/day, gap honored) | 90 |
| LGFC-owned D1 story sources (non-Eig briefs) | 16 |
| Eig *Luckiest Man* sources excluded from social | 4 (website-only) |
| Draft rows total | 467 |
| Rows with `media_mode=photo` | 70 |
| Rows with `media_mode=text_quote_or_graphic` | 397 |
| Rows marked `lgfc_owned=true` | 397 |

### Photo shortfall

With only **5** cleared photos and a **4-day** reuse gap, photo capacity (~**90** slots) is far below the **467** platform-rows in the ramp. Most rows are therefore **text / quote / graphic-only**, especially on **2027-06-01** and **2027-06-02**. Clearing more B2 photos (including Product Authority uploads under #5208) or producing LGFC graphics remains the supply path before publication Go.

### Eig website-only exclusions (not scheduled on social)

| Content source id | Title | Channel eligibility |
| --- | --- | --- |
| `d1:story:lou-gehrig-appreciation-day-july-4-1939` | Lou Gehrig Appreciation Day, July 4, 1939 | website |
| `d1:story:eig-the-crowd-at-yankee-stadium-on-july-4-1939` | Eig: the crowd at Yankee Stadium on July 4, 1939 | website |
| `d1:story:eig-the-iron-horse-and-the-babe` | Eig: the Iron Horse and the Babe | website |
| `d1:story:eig-we-want-lou` | Eig: 'We want Lou!' | website |

## Zapier task totals (Facebook + Instagram)

One Zapier task per Facebook post and one per Instagram post (strategy page). Against Zapier Free (**100 tasks/month**):

| Month | FB+IG tasks | Fits Free plan? |
| --- | ---: | --- |
| 2027-04 | 60 | Yes |
| 2027-05 | 124 | **No — plan decision required** |
| 2027-06 | 70 | Yes |

April fits Free. **May does not.** June 1–10 alone fits Free but shares the month with any other Zapier use. Product Authority decides paid Zapier vs direct GitHub-to-platform by **2027-03-01**.

## Promoted-message phases

| Dates | `promoted_message` value |
| --- | --- |
| 2027-04-01 to 2027-04-30 | `fundraiser` |
| 2027-05-01 to 2027-05-27 | `fundraiser_auction` |
| 2027-05-28 to 2027-05-31 | `auction_lou_gehrig_day` |
| 2027-06-01 | `lou_gehrig_day_auction_fundraiser` |
| 2027-06-02 | `lou_gehrig_day` |
| 2027-06-03 to 2027-06-08 | `fundraiser_auction_lou_gehrig_day` |
| 2027-06-09 to 2027-06-10 | `wrap_up` |

## Row schema

Each JSON row: `date`, `time` (America/New_York), `platform`, `promoted_message`, `content_source_id` (B2 `b2:photo:<id>` or D1 `d1:…`), `lgfc_owned`, `channel_eligibility`, `media_mode`, `status=draft`.

## Assumptions recorded (open Product Authority decisions unchanged)

- Pinterest uses the proposed lower cadence cap in the strategy page (Product Authority open decision).
- Auction public start 2027-05-28 12:00 AM ET (strategy page; #5210/#5212 titles stale).
- Multi-slot day times: 1→10:00; 2→10:00+18:00; 3→10/14/18; 4→09/12/15/18; 6→08..18 even; 15→hourly 08:00–22:00 ET.
- Zapier Free 100 tasks/month: May FB+IG exceeds Free; paid Zapier or direct GitHub-to-platform remains Product Authority decision by 2027-03-01.
- UTM vs footer_required unresolved; rows do not invent UTM links.
- Cleared B2 photo inventory sized from data/social-post-queue.json rights_cleared_photo_ids (5 ids); photo_reuse_min_gap_days=4.
- LGFC-owned priority: club editorial stories from data/stories/2026-11-23-gehrig-batch-001.json (non-Eig) marked lgfc_owned=true; cleared B2 photos marked lgfc_owned=false until lgfc_owned_confirmed is recorded in D1.
- On 2027-06-01 and 2027-06-02, after limited free photos, rows use text/quote/graphic-only media_mode per Product Authority direction on #5775.

## Verification

- Rows cover 2027-04-01 through 2027-06-10 and match the per-platform cadence table.
- No social row uses Eig *Luckiest Man* content.
- LGFC-owned D1 stories are preferred in the content cycle before cleared B2 photos.
- Zapier FB+IG monthly totals are listed above.
- Writable paths only: this page and `data/social-2027-schedule-draft.json`.

## Rollback

Revert the pull request. Both files are new; nothing reads them yet.

