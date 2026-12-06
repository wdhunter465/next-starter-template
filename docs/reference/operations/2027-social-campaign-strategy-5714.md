---
Doc Type: Reference
Audience: Product Authority, CMO content owners, Operations, and implementation agents
Authority Level: Controlled
Owns: The 2027 Lou Gehrig Day / fundraiser / auction / website social campaign overlay: fixed dates, cadence ramp draft, platform cost limits, and the open deliverable slots for themes, calendar, and drafts (#5714)
Does Not Own: Daily archive posting flow (see /docs/reference/operations/social-posting-strategy-revised-2026-11.md); publication Go (#4438); Givebutter campaign creation (#4430); auction launch Issues (#5210, #5212)
Canonical Reference: /docs/reference/operations/social-posting-strategy-revised-2026-11.md
Related Issues: #5714, #4438, #4414, #2093, #4430, #5210, #5212, #5214, #5479
Last Reviewed: 2026-12-06
---

# 2027 social campaign strategy scaffold (#5714)

## Decision

Product Authority, 2026-12-05 (#5714): develop the social strategy between now and **2027-03-01**, begin implementing in **April 2027**, and ramp through May to **Lou Gehrig Day, 2027-06-02**. Posts promote four things: **Lou Gehrig Day, the fundraiser, the fundraiser auction, and the new website.** Drafts are created now. **Nothing about the 2027 campaign is published before April** (publication Go stays on #4438).

This page records the fixed facts and the first cadence draft from that Issue. It does **not** invent campaign themes, dated story/photo picks, or post text. Claude Code (content owner on #5714) fills those deliverables; Cursor builds inventory support after that direction.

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

## Starting points already in the repository

- Flow, media rules, and messaging phases: `docs/reference/operations/social-posting-strategy-revised-2026-11.md`
- Enforced messaging phases: `data/social-messaging-calendar.json`
- Queued post texts/photos: `data/social-post-queue.json` (campaign drafts stay `draft`, not queued, until publication Go)

## Deliverable slots (owner: Claude Code on #5714)

| # | Deliverable | Status |
| --- | --- | --- |
| 1 | Themes (Gehrig the player / man / legacy, fundraiser purpose, auction, website) tied to rights-cleared archive stories and photos | Open — Claude Code |
| 2 | Per-account cadence tables (Facebook Page, Instagram, X, Pinterest) for baseline, April, May, last two weeks, and 6/2 | Open — Claude Code |
| 3 | Dated content calendar 2027-04-01 to 2027-06-10 (theme, story, photo, CTA) | Open — Claude Code |
| 4 | Draft post text and photo per calendar date in inventory, status `draft` | Open — after 1–3; Cursor inventory support at Claude Code's direction |
| 5 | Rights check for every planned photo | Open — with 3–4 |
| 6 | Weekly measurement set (reach, site clicks, fundraiser traffic) | Open — Claude Code |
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
