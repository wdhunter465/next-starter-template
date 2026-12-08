---
Doc Type: Reference
Audience: Product Authority, CMO content owners, Operations, and implementation agents
Authority Level: Controlled
Owns: The 2027 Lou Gehrig Day / fundraiser / auction / website social campaign overlay: fixed dates, themes, per-account cadence, calendar outline, measurement, platform cost limits, and the open deliverable slots for dated drafts (#5714)
Does Not Own: Daily archive posting flow (see /docs/reference/operations/social-posting-strategy-revised-2026-11.md); publication Go (#4438); Givebutter campaign creation (#4430); auction launch Issues (#5210, #5212)
Canonical Reference: /docs/reference/operations/social-posting-strategy-revised-2026-11.md
Related Issues: #5714, #4438, #4414, #2093, #4430, #5210, #5212, #5214, #5479
Last Reviewed: 2026-12-08
---

# 2027 social campaign strategy scaffold (#5714)

## Decision

Product Authority, 2026-12-05 (#5714): develop the social strategy between now and **2027-03-01**, begin implementing in **April 2027**, and ramp through May to **Lou Gehrig Day, 2027-06-02**. Posts promote four things: **Lou Gehrig Day, the fundraiser, the fundraiser auction, and the new website.** Drafts are created now. **Nothing about the 2027 campaign is published before April** (publication Go stays on #4438).

This page records the fixed facts, the themes, the per-account cadence, the calendar outline and the measurement set (draft of 2026-12-08, Claude Code). It does **not** contain dated story or photo picks or post text: those are deliverables 4 and 5, which follow Product Authority's reaction to this draft and a rights check on every photo. Cursor builds inventory support after that direction.

The daily archive posting path in `social-posting-strategy-revised-2026-11.md` continues unchanged during planning.

## Fixed dates

| Date | Event |
| --- | --- |
| 2027-01-01 | New website live |
| 2027-02-01 | Fundraiser draft published (Givebutter) |
| 2027-03-01 | Strategy review and approval (#5714) |
| 2027-03-25 | Fundraiser window opens |
| 2027-04-01 | Campaign posts begin (ramp) |
| 2027-05-01 | Daily surge begins; frequency rises each day |
| 2027-05-19 | Content freeze for Lou Gehrig Day |
| 2027-05-28, 12:00 AM ET | Auction begins (runs to 2027-06-07). Product Authority, 2026-11-24 |
| 2027-06-02 | Lou Gehrig Day |
| 2027-06-07 to 2027-06-10 | Fundraiser close and wrap-up (#5214) |

**Stale peer titles:** #5210 and #5212 still say auction launch **2027-05-01**. The controlling date here is **2027-05-28**. Correct those Issues under their own allowlists; do not treat 5/1 as the auction start for this campaign.

## Cadence ramp (first draft)

Product Authority, 2026-12-05: daily posting from 5/1, increasing to **hourly on Lou Gehrig Day (6/2)**. First draft to test against tool limits:

| Window | Posts per day (all accounts combined intent; per-account split TBD) |
| --- | --- |
| 2027-05-01 to 2027-05-14 | 1 |
| 2027-05-15 to 2027-05-21 | 2 |
| 2027-05-22 to 2027-05-27 | 3 |
| 2027-05-28 to 2027-05-31 (auction open) | 4 |
| 2027-06-01 | 6 |
| 2027-06-02 | Hourly |

Baseline before April remains the revised strategy: one post a day at 10:00 America/New_York (two a day only in the existing 2027-06-01 to 2027-06-08 window until this campaign schedule replaces it by Product Authority approval).

## Limits the schedule must respect

| Constraint | Note |
| --- | --- |
| Zapier Free | 100 tasks/month. Facebook and Instagram use one Zap task per post each. The May ramp draft is about **124** FB+IG tasks in May alone → needs a paid Zapier plan **or** a direct GitHub-to-platform path. Decision for Product Authority by **2027-03-01**. |
| Buffer (X, Pinterest) | Free-plan and API rate limits to confirm before the surge. |
| Backblaze | $1/day download cap, $60/month hard maximum. More posts mean more photo reads even with caching. |
| Platform spam rules | Hourly Instagram/Facebook needs distinct content each hour. |

## Themes (deliverable 1, draft 2026-12-08)

Four things are promoted (Product Authority, 2026-12-05): Lou Gehrig Day, the fundraiser, the auction, the new website. Every post promotes the phase's message in `data/social-messaging-calendar.json` and carries one story theme from the archive, so the feed stays varied while the message stays on target.

**Story themes** (what the post is about; pool is the published Library stories and the member timeline; each needs the rights check below):

| Theme | What it covers | Examples already in the Library or timeline |
| --- | --- | --- |
| The player | Streak, records, World Series, the 1927 season | "The Headache That Made History" (6/2/1925), the 4-home-run game, 1927 Ruth and Gehrig |
| The man | Family, Columbia, character, the rule broken once | "Before the Pinstripes: Gehrig's One Afternoon at Columbia", Eleanor, immigrant family |
| The legacy | The farewell speech, number 4, Hall of Fame, ALS awareness | "The Luckiest Man on the Face of the Earth", "A Rule Broken Once: Gehrig's Special Election to Cooperstown", the Ice Bucket Challenge |

**Promotion themes** (what the call to action is, by phase; wording must satisfy the messaging calendar):

| Phase | Dates | Promotion | Call to action |
| --- | --- | --- | --- |
| Fundraiser | 2027-04-01 to 04-30 | The fundraiser is open (window opened 03-25), the $10,000 goal, the three awards (Funding the Fight, Raising Awareness, 2027 Champion) | Donate or join as a fundraiser on the Givebutter campaign link |
| Fundraiser and auction preview | 2027-05-01 to 05-27 | Fundraiser plus "the auction opens May 28" (the calendar requires both words from 05-01) | Donate; see the auction preview |
| Auction and Lou Gehrig Day | 2027-05-28 to 05-31 | Auction is open; Lou Gehrig Day is June 2 | Bid; donate |
| Final push | 2027-06-01 to 06-08 | Lou Gehrig Day (06-02), last days of the auction and the fundraiser (closes 06-07, 11:59 PM ET) | Bid; donate before the close |
| Wrap-up | 2027-06-09 to 06-10 | Thanks, results; no promotion after 06-08 (calendar rule) | Visit the site |

Website: the new site (live 2027-01-01) is the destination of the link in every post, so it is part of each call to action, not a separate theme after January.

**Not allowed without an approved exact sentence (Product Authority, 2026-11-30):** any tax-deduction claim and any "100% goes to" claim. Prizes: wording is drafted, Product Authority approves. No member data in any post.

## Cadence per account (deliverable 2, draft 2026-12-08)

Posts per account per day. "Ramp" is Product Authority's direction of 2026-12-05 (1 a day to 05-14, 2 to 05-21, 3 to 05-27, 4 to 05-31, 6 on 06-01, hourly on 06-02). Baseline stays one post a day at 10:00 New York.

| Window | Facebook Page | Instagram | X | Pinterest (proposed cap) |
| --- | --- | --- | --- | --- |
| Baseline to 2027-03-31 | 1 | 1 | 1 | 1 |
| 04-01 to 04-30 (campaign begins) | 1 | 1 | 1 | 1 |
| 05-01 to 05-14 | 1 | 1 | 1 | 1 |
| 05-15 to 05-21 | 2 | 2 | 2 | 1 |
| 05-22 to 05-27 | 3 | 3 | 3 | 2 |
| 05-28 to 05-31 (auction open) | 4 | 4 | 4 | 2 |
| 06-01 | 6 | 6 | 6 | 3 |
| 06-02 (Lou Gehrig Day) | hourly, 08:00 to 22:00 ET (15) | hourly, 08:00 to 22:00 ET (15) | hourly, 08:00 to 22:00 ET (15) | 4 |
| 06-03 to 06-08 | 2 | 2 | 2 | 1 |
| 06-09 to 06-10 | 1 | 1 | 1 | 1 |

Pinterest is capped lower on purpose: pins are long-lived rather than high-frequency, and repeating the same pin earns little. This is a proposal for Product Authority; the ramp itself is not changed.

**What each tool must carry** (Facebook and Instagram run through Zapier, one task per post each; X and Pinterest through Buffer):

| Month | Facebook + Instagram Zapier tasks (ramp as above) | Against the Free plan's 100 a month |
| --- | --- | --- |
| April | 60 | Fits (uses 60) |
| May | 124 | **Does not fit** |
| June 1 to 10 | 70 | Fits alone, but not on top of any other use |

So the May surge needs the decision already listed below (paid Zapier plan or a direct GitHub-to-platform path for Facebook and Instagram) by 2027-03-01. Zapier's GitHub trigger on the Free plan polls about every 15 minutes, so "hourly" on Facebook and Instagram will land up to about 15 minutes late.

**Supply risk:** hourly posting needs about 15 distinct posts on 06-02 and 6 on 06-01. As of 2026-11-15 only five photos were rights-cleared, and a photo may not repeat within 4 days. The surge needs either many more cleared photos (including Product Authority's B2 uploads, #5208) or text and quote posts, plus fundraiser and auction graphics made by us. Deliverable 5 sizes this before drafting.

## Calendar outline (deliverable 3, draft 2026-12-08)

Week-level outline. Daily dated rows with the story, the photo and the call to action are deliverable 4, drafted after Product Authority reacts to this outline and after the rights check.

| Dates | Phase message | Story theme rotation | Notes |
| --- | --- | --- | --- |
| 04-01 to 04-07 | Fundraiser is open | Legacy, then player | First campaign week; every post links the Givebutter campaign |
| 04-08 to 04-14 | Fundraiser; the three awards explained | Man, player | One post a week explains one award |
| 04-15 to 04-21 | Fundraiser; progress toward $10,000 | Player, legacy | Progress numbers only from Givebutter (read-only) |
| 04-22 to 04-28 | Fundraiser; how to start your own fundraising page | Man, legacy | Depends on participant fundraising being on (#4430) |
| 04-29 to 05-07 | Fundraiser, auction coming 05-28 | Player | Calendar needs both words from 05-01; daily surge begins 05-01 |
| 05-08 to 05-14 | Fundraiser and auction preview | Man, legacy | One a day |
| 05-15 to 05-18 | Fundraiser and auction preview | Rotate | Two a day |
| 05-19 | Content freeze for Lou Gehrig Day | n/a | Lou Gehrig Day content approved and locked |
| 05-20 to 05-27 | Auction item previews | Rotate; legacy heavier | 3 a day from 05-22; item posts use approved item photos |
| 05-28 to 05-31 | Auction opens (12:00 AM ET 05-28); Lou Gehrig Day is June 2 | Legacy, player | 4 a day; all three words required |
| 06-01 | Lou Gehrig Day tomorrow; last week of the auction | Legacy | 6 posts |
| 06-02 | Lou Gehrig Day | Legacy, player, man (rotating each hour) | Hourly 08:00 to 22:00 ET; content frozen 05-19 |
| 06-03 to 06-07 | Last days; close 06-07, 11:59 PM ET | Rotate | 2 a day (existing June window) |
| 06-08 | Final hours | Legacy | 2 posts |
| 06-09 to 06-10 | Thank you and results | Legacy | No promotional wording after 06-08 |

## Measurement (deliverable 6, draft 2026-12-08)

Weekly, read-only, no member data. Reuse the weekly social metrics run (`data/social-metrics/`, #5721) and add the fundraiser and site rows.

| What | Source | Frequency |
| --- | --- | --- |
| Posts, impressions or reach, reactions, link clicks, per account | Buffer (X, Pinterest), Zapier reads (Facebook, Instagram), as in the existing run | Weekly (Monday) |
| Visits to the site from social, by platform | Site analytics; posts carry `utm_source=<platform>&utm_campaign=lgd2027` on the link (decision below) | Weekly |
| Fundraiser: raised, donors, by week | Givebutter, read-only campaign totals | Weekly, daily in the last two weeks |
| Auction: bids and items sold | Givebutter auction totals | Daily from 05-28 |

**If a theme underperforms:** compare each story theme's click-through (link clicks divided by impressions) to the trailing four-week median across all themes. Two weeks in a row below it means the next week's rotation drops that theme to one post and moves its slots to the best performer. These thresholds are a proposal. The call to action, not the story, is never changed in a week without a recorded reason. Nothing changes the messaging calendar rules.

## Starting points already in the repository

- Flow, media rules, and messaging phases: `docs/reference/operations/social-posting-strategy-revised-2026-11.md`
- Enforced messaging phases: `data/social-messaging-calendar.json`
- Queued post texts/photos: `data/social-post-queue.json` (campaign drafts stay `draft`, not queued, until publication Go)

## Deliverable slots (owner: Claude Code on #5714)

| # | Deliverable | Status |
| --- | --- | --- |
| 1 | Themes (Gehrig the player / man / legacy, fundraiser purpose, auction, website) tied to rights-cleared archive stories and photos | Draft 2026-12-08 — awaiting Product Authority |
| 2 | Per-account cadence tables (Facebook Page, Instagram, X, Pinterest) for baseline, April, May, last two weeks, and 6/2 | Draft 2026-12-08 — awaiting Product Authority |
| 3 | Dated content calendar 2027-04-01 to 2027-06-10 (theme, story, photo, CTA) | Week-level outline 2026-12-08; daily rows follow deliverable 4 |
| 4 | Draft post text and photo per calendar date in inventory, status `draft` | Open — after 1–3; Cursor inventory support at Claude Code's direction |
| 5 | Rights check for every planned photo | Open — with 3–4 |
| 6 | Weekly measurement set (reach, site clicks, fundraiser traffic) | Draft 2026-12-08 — awaiting Product Authority |
| 7 | Product Authority review package on or before 2027-03-01 | Open |

## Rules

- Drafts and strategy only until Product Authority gives the publication Go (#4438).
- No member data in this plan.
- No new tools or paid plans without a Product Authority decision (Zapier path above).
- Daily archive posting continues unchanged while this campaign is planned.

## Milestones

| Date | Checkpoint |
| --- | --- |
| 2026-12-31 | Themes and cadence proposal |
| 2027-01-31 | Draft calendar through 2027-04-30 |
| 2027-02-15 | Draft calendar through 2027-06-10 |
| 2027-03-01 | Product Authority review |

## Open decisions for Product Authority

1. Zapier paid plan vs direct GitHub-to-platform for Facebook/Instagram before the May surge.
2. Whether the campaign schedule replaces or sits beside the revised-strategy June double-post window.
3. Confirmation that auction public start is 2027-05-28 (and #5210 / #5212 titles should move off 2027-05-01).
4. Pinterest cadence cap (1 to 4 a day instead of the full ramp), as proposed above.
5. UTM tags (`utm_source`, `utm_campaign=lgd2027`) on every post link so site visits can be attributed to a platform. Note: the queue checker requires every post to end with the exact footer in `data/social-post-queue.json` (`footer_required`, `https://lougehrigfanclub.com`; `scripts/ops/social-post-queue.mjs`), so UTM tags need either a change to that footer or a second link, which is a separate decision and PR.
6. Hourly posting on 06-02 for Facebook and Instagram, given the up-to-15-minute lag on the Free plan and the need for about 15 distinct posts.
7. Givebutter end time: the draft campaign ends 2027-06-07 at 11:45 PM ET, but the decision is 11:59 PM ET (#4430).
