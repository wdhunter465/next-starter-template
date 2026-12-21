---
Doc Type: Reference
Audience: Product Authority, Operations, and implementation agents
Authority Level: Controlled
Owns: The revised social posting strategy: how a post moves from the repository to the tools to the platforms, the daily schedule, and the messaging calendar through June 2027
Does Not Own: The post texts and photos (see data/social-post-queue.json); platform accounts, plans and credentials; the original design and its history (see /docs/reference/operations/social-daily-post-automation-design.md)
Canonical Reference: /docs/reference/operations/social-daily-post-automation-design.md
Related Issues: #5173, #5143, #5158, #5170, #4416, #5196, #5714, #5774, #5863, #6182
Last Reviewed: 2026-12-18
---

# Revised social posting strategy (2026-11-10)

## Decision

Product Authority, 2026-11-10: consistency of daily posting comes first. The RSS feed path (#5158) was awkward in practice: field-mapping mistakes put two wrong posts on the Facebook Page on 2026-11-09, polling can run 15 minutes late, and each Zap had to interpret a feed. It was retired from the daily path, and Product Authority removed the Zapier RSS Zaps and the feed route from the repository on 2026-11-12 (#5158).

## Content rule (2026-12-18, #6182)

**Social post text is about Lou Gehrig or is Lou Gehrig related. LGFC announcements on planned dates are the exception. A social post never gives technical information about how the website is built, hosted, secured or administered (design, stack, vendors and services, endpoints, configuration, credentials, security measures, bugs, outages). Ever.** Product Authority, 2026-12-18 (#6182), amended 2026-12-21 (#6259). The rule exists to keep attackers from learning how the site works; it does not forbid the club announcing its own news. This holds for every platform and source: queue, schedule draft, Zap and manual post.

**Announcements.** The planned announcement dates are listed in `announcement_dates` in `data/social-post-queue.json` (website launch 2027-01-01, fundraiser start 2027-02-01, auction start 2027-05-01, Lou Gehrig Day 2027-05-28, final push 2027-06-01; Product Authority to confirm). On those dates a post may announce the club's own news and features (for example the fundraiser, or that members can sign in). On every other date a post gives no club-feature information (pages, forms, sign-in, accessibility or WCAG statements, how to use the site). The messaging calendar sets no daily wording requirement, so a post does not have to mention the fundraiser or the auction; it still may not mention them after 2027-06-08 (`must_not_match`). Every post also has a photo. Posts already drafted through 2027-03-31 keep their URL footer and publish as is (Product Authority, 2026-12-20). From 2027-04-01 (`footer_text_only_from` in `data/social-post-queue.json`) a post has no URL, because Facebook penalizes posts with external links: it ends with the text-only footer "Explore his story with the Lou Gehrig Fan Club. Find us at lougehrigfanclub.com." The queue check enforces both the footer and the no-URL rule (`footerRuleFor`, `hasUrl`), and enforces the content rule for approved posts from 2026-12-19: technical wording fails on every date (`technicalInfoHit`), club-feature wording fails except on an announcement date (`websiteInfoHit`, `isAnnouncementDate`), all in `scripts/ops/social-post-queue.mjs`.

Posts published before the rule (the 2026-11-13 to 2026-11-30 relaunch series, the 2026-12-05 Ask a Question and 2026-12-12 Contact posts, and the 2026-12-18 accessibility post) stay on record. Four queued "Website:" posts (2026-12-23, 2027-01-08, 2027-01-15, 2027-01-22) are skipped.

## Flow

```
queue + messaging calendar in the repository (reviewed in a pull request)
        |  GitHub cron, every 30 minutes around 10:00 New York (and 18:00 from 2027-06-01)
        v
OPS jobs (ledger prevents a second send)
   X ............ Buffer API, channel GehrigFanClub                  (ops-social-post-x.yml)
   Pinterest .... Buffer API, channel lougehrigfanclub (since #5600)  (ops-social-post-x.yml)
   Facebook Page, Instagram:
        one GitHub Issue per platform, labelled social-post + social:<platform>
        title = image address, body = the post text exactly         (ops-social-post-dispatch.yml)
        |
        v
one Zap per platform (Facebook Page, Instagram), trigger GitHub "New Labeled Issue", then the platform action
```

The Zap maps only two fields: Issue Body to the message, caption or description, and Issue Title to the photo address. Nothing else is mapped, so there is little to get wrong. Each platform keeps the simple connection it already has in Zapier and Buffer. The photo address is the existing site route `/api/social/image/<id>`, public only from the post's publish time.

## Platform differences

The queue's `platforms` list decides where a post goes. The checks are in the queue checker, not in the Zaps.

**Media rule: fit, pad, never crop (Product Authority, 2026-11-12, #5196).** A photo is adapted to each platform by fitting the whole photo inside the allowed frame and filling the rest with one neutral background. It is never cropped and never distorted. The original is never changed.

| Item | Standard |
| --- | --- |
| Background colour, every platform | `#f5f1e8` (the paper tone of the cleared photos) |
| Instagram | Limits: ratio 4:5 to 1.91:1, JPEG, up to 8 MB, width 320 to 1440 px (Instagram Graph API, `ig-user/media`). A photo inside the ratio is only scaled to 1080 px wide. A taller photo is padded at the sides to 1080x1350. A wider one is padded above and below to 1080x566. The Instagram Issue title is `/api/social/image/<id>?for=instagram`. |
| Pinterest | 2:3 recommended; the original is sent. A photo taller than 2:3 (width/height under 2/3) may be cut off in feeds (Pinterest creative best practices). See the per-photo table below. |
| X | JPG, PNG, GIF or WEBP up to 5 MB; photos between 2:1 and 3:4 (width/height from 0.75 to 2.0) show in full, others are cropped in the feed preview only (X media best practices). The original is sent and the full photo stays one tap away. A padded X variant is not built (decision open for Product Authority). |
| Facebook Page | Organic Page photo upload accepts native aspect (Graph API `/{page-id}/photos`); max 10 MB. Feed guidance prefers 4:5. Product chose B on #5291, so Facebook reuses the same 4:5 padded variant as Instagram. The Facebook Issue title is `/api/social/image/<id>?for=facebook`, and the route serves the stored `social-variants/instagram/<photo id>.jpg` object. |

### Cleared photos vs platform rules (recorded 2026-11-15, #5196)

Sizes from `social-audit` evidence (`photo.width` / `photo.height`). Ratio is width÷height.

| Photo | Size | Ratio | Instagram | Pinterest (2:3) | X feed preview (3:4…2:1) |
| --- | --- | --- | --- | --- | --- |
| 858 | 1858×2914 | 0.638 | Pad (below 4:5) | May cut off (taller than 2:3) | Preview crop (below 3:4) |
| 859 | 1024×768 | 1.333 | In range (scale only) | OK | Full |
| 860 | 1774×2272 | 0.781 | Pad (below 4:5) | OK | Full |
| 862 | 1859×2015 | 0.923 | In range (scale only) | OK | Full |
| 864 | 2424×3397 | 0.714 | Pad (below 4:5) | OK | Preview crop (below 3:4) |

Live check 2026-11-15: post `2026-11-15-daily` (photo 859) — dispatch run `43728316005` success; Instagram hand-off #5295 title uses `?for=instagram`; that URL returned HTTP 200 (JPEG served). Facebook #5294 and Pinterest #5296 opened the same run.

How the shared 4:5 variant is made: before each Instagram or Facebook hand-off, the posting job fetches the original from the site (public only from the publish time), pads it with `scripts/ops/social-pad-variant.mjs`, and stores it in the photo bucket at `social-variants/instagram/<photo id>.jpg`. The upload is additive and never overwrites or deletes. The image route serves that object for `?for=instagram` and `?for=facebook`, only after the post's publish time. **As built,** it also requires the photo to remain on the reviewed rights-cleared list until the master use decision (#5786) replaces that gate; policy (#5774) is the two-column / channel model, not “pending forever unused.” If the variant is missing the route returns an error: it never falls back to the original for Instagram or Facebook. The geometry and the Instagram limits are covered by `tests/social-pad-variant-5196.test.mjs`. No Cloudflare setting or binding is changed.

## Schedule

| Dates | Posts per day |
| --- | --- |
| 2026-11-10 to 2027-05-31 | 1, at 10:00 New York |
| 2027-06-01 to 2027-06-08 | 2, at 10:00 and 18:00 New York |
| From 2027-06-09 | 1, at 10:00 New York |

A post later than 4 hours after its time is skipped and opens an Operations Issue (existing heartbeat, #5159). The queue checker also reports any day or slot in the next 14 days with no approved post.

## Messaging calendar

Held in `data/social-messaging-calendar.json` and enforced by the queue checker for posts from 2026-11-13 (earlier posts are grandfathered).

| Dates | Every post promotes |
| --- | --- |
| 2026-11-10 to 2027-01-31 | the website launch |
| 2027-02-01 to 2027-04-30 | the fundraiser |
| 2027-05-01 to 2027-05-27 | the fundraiser and auction |
| 2027-05-28 to 2027-06-08 | the fundraiser, auction and MLB Lou Gehrig Day 2027 |
| From 2027-06-09 | nothing promotional (no fundraiser, auction or website-launch wording) |

## Cost and limits

$0. Zapier Free allows 100 tasks a month; two Zaps at one post a day use about 60 (three before Pinterest moved to Buffer, about 90), and the June double-posting week adds about 24 more. Buffer Free holds 10 queued posts; the job sends each post at once, so the queue limit does not apply. Zapier's GitHub trigger polls about every 15 minutes on the Free plan, so Facebook and Instagram can post up to about 15 minutes after 10:00 (X and Pinterest are sent by the job at once).

## Open items

- **Content supply (decided 2026-11-12).** The reviewed queue still lists five rights-cleared photos as the as-built send set (until #5786). Prefer those clearer ranks when choosing among alternatives (#5497 / #5774). Product Authority chose to reuse them with new launch text: a photo may repeat but not within 4 days of its last use, and Instagram posts use a padded variant of the photo (#5196), so no cleared photo is left off Instagram. Posts for 2026-11-13 to 2026-11-30 are queued; the posts from 2026-12-01 need the new footer wording (#2093). A wider cleared set still makes the rotation less repetitive.
- **Zaps.** Product Authority creates the three GitHub-triggered Zaps (`docs/how-to/ops/social-feed-zaps-setup.md`) The old RSS Zaps are removed.
- **Verification.** Confirm the Zapier GitHub "New Labeled Issue" trigger is on the Free plan.
- **2027 campaign overlay (#5714).** Lou Gehrig Day / fundraiser / auction / website surge (April–June 2027) is planned separately in `docs/reference/operations/2027-social-campaign-strategy-5714.md`. Nothing from that campaign publishes before April; publication Go stays on #4438. This revised strategy remains the daily archive path until Product Authority adopts the campaign schedule.
