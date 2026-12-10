---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: Operator steps to remove a published record from the website and each social platform, record evidence, and notify the owner
Does Not Own: The decision to remove, platform credentials, automated delete jobs, or Production schema changes
Canonical Reference: /docs/reference/design/published-record-removal-5795.md
Related Issues: #5864, #5774, #5795, #5496
Last Reviewed: 2026-12-09
---

# Remove a published record from the website and each social platform

## Purpose

When LGFC is asked or told to remove a published record, or a denial takes effect on a stated date, an operator finds every place that record was published and removes it quickly, then notifies the owner. Product Authority confirmed this requirement on #5774 (2026-12-09). The design note is `docs/reference/design/published-record-removal-5795.md` (#5795).

This runbook is **manual where tools cannot delete**. Buffer can delete only from Buffer. Zapier has no reliable Facebook Page delete action on the current plan. Instagram cannot be deleted through Zapier or Buffer. Do not invent automation here; takedown decisions stay with Product Authority.

## Revocation rule (forward-only)

Product Authority on #5774 (2026-12-09, answers to the five matrix questions):

- **Forward from a stated date.** When written permission is revoked (or a denial takes effect) on a date, stop new publication from that date. Content published **before** that date stays up unless the owner asks for removal.
- **Owner-request exception.** If the owner asks for removal of anything already published (including under informal approval), remove it and notify them.
- **On or after the effective date.** If something was published on or after the stated date, remove it quickly and notify the owner.

## Prepare, do not remove (pending / denied)

When the master status is **pending** (including pending/denied after earlier use), or a denial is recorded but **no owner removal request** and **no stated effective date that requires take-down of existing placements**:

1. Open the Issue and record the status change and effective date (if any).
2. Stop **new** use: queue builders and send paths must not pick the record (master deny / photo block / inventory suppress as available).
3. Leave existing website and social placements up.
4. Do **not** delete platform posts in this case.
5. If the owner later asks for removal of prior use, switch to the full Steps below.

## Find where it was used

Expect gaps. List every source you checked on the Issue, including empty results.

| Source | What it can show | Known gap (#5795) |
| --- | --- | --- |
| Usage / placement history | `content_inventory_placement_history`, `content_inventory_events` | Incomplete for social permalinks |
| Queue history | `data/social-post-queue.json`, hand-off Issues labelled `social-post` | Historical posts before the queue |
| `social_post_ledger` | Per-platform status and any stored `platform_post_id` | Often an Issue id or hand-off marker, not a Graph/Buffer post id |
| Buffer history | X and Pinterest sends | Deletes from Buffer only; may not remove the live platform post |
| Platform UIs | Facebook, Instagram, X, Pinterest search by date, caption, or photo | Time-box residual risk; document what you could not find |
| Website / photos | Inventory row, photo id, Club Home / library URLs | Social use may bypass inventory history |

## Steps

1. **Receive the request and open an Issue.** Use `/contact` or email intake when present (#5496). Record requester organisation (not personal names in the public Issue), the item (photo id, inventory id, or URL), type (removal / denial effective / owner ask), and the stated effective date if any. Product Authority decides the take-down; agents do not invent one.
2. **Apply the rule.** Confirm whether this is full removal (owner ask, or published on/after the effective date) or **prepare, do not remove** (pending / forward-only stop of new use). Write the choice on the Issue.
3. **Discover placements.** Search the sources in the table above. Paste a checklist on the Issue: website URLs, photo ids, and each social permalink or “not found”.
4. **Website.** Remove from public display (automatic paths exist; confirm by eye):
   - **Inventory / Library item:** use `POST /api/admin/editorial/suppress` per `docs/how-to/website/takedown-soft-delete-and-recovery.md` (status becomes `archived`; row and audit fields stay).
   - **Photo:** Admin → **Photos (Block/Restore)** — block / suppress so public photo routes stop serving it (`rights_status` blocked or equivalent). This is suppression, not B2 delete, unless a separate Product Authority Go authorises `docs/how-to/ops/remove-photos.md`.
   - Confirm the public URL or `/api/photo-media/<id>` no longer shows the item.
5. **X (Twitter).** **Manual today** for a reliable live delete. Sends go through Buffer. Buffer delete removes the item from Buffer only and may not delete the post on X. Sign in as the account operator for `GehrigFanClub`, open the post from the checklist (Buffer history or X search), delete on X, then remove or clear the matching Buffer update if it remains. Record the X URL and delete time on the Issue. Who may do it: Product Authority or a named admin with the X credentials — not an agent session without that Go.
6. **Pinterest.** **Manual today** for a reliable live delete. Pins go through Buffer (`lougehrigfanclub` board). Same limit as X: Buffer delete is not enough by itself. Delete the pin in the Pinterest business account UI (and clear Buffer if needed). Record the pin URL and time. Who may do it: Product Authority or a named admin with Pinterest/Buffer access.
7. **Facebook.** **Manual today.** Daily posts are created by Zapier (**Facebook Pages → Create Page Post**). There is no reliable delete action on the current Zapier Free / Pages setup. In Meta Business Suite (or the Page), find the post by date/caption/photo and delete it. Record the post URL (or screenshot if the URL is gone) and time. Who may do it: Product Authority or a named admin with Page access.
8. **Instagram.** **Manual only.** Instagram cannot be deleted through Zapier or Buffer under the current tool chain (#5795). Delete in the Instagram app or Meta tools. Capture a screenshot or note before/after, then mark the Issue row `removal_method=manual`. Master deny / photo block still prevents reshare even if a residual post is hard to find. Who may do it: Product Authority or a named admin with Instagram access.
9. **Record each removal.** On the source Issue (and the rights/removal log when #5496 exists), for every placement: platform, URL or external id, date/time removed, method (`suppress` / `photo-block` / `manual`), operator, and link to evidence (workflow run, screenshot path, or Issue comment).
10. **Notify the owner.** Reply that the website is cleared and list each social platform as done or still searching. Acknowledge promptly as time allows; **no published response-time SLA** (Product Authority, 2026-11-23). Keep personal contact details out of the public repository Issue.

## What to record and where

| What | Where |
| --- | --- |
| Request, effective date, rule applied (remove vs prepare-only) | Source Issue body / first comment |
| Placements found and gaps | Source Issue checklist |
| Website suppress / photo block evidence | Issue comment + admin audit fields on the row |
| Each platform removal (date, URL, method, who) | Source Issue; future intake log (#5496) |
| Owner notification sent | Issue comment (organisation + date only in public text) |

## Rollback

Website suppress and photo block are reversible through the same admin tools with a new Product Authority Go. Platform deletes are not reversible from this repository; restore only if the platform still holds a copy and Product Authority authorises a re-post.

## Related

- Design: `docs/reference/design/published-record-removal-5795.md`
- Website suppress: `docs/how-to/website/takedown-soft-delete-and-recovery.md`
- Photo block policy: `docs/reference/website/lou-gehrig-rights-privacy-publication-review.md`
- Social send path: `docs/how-to/ops/social-feed-zaps-setup.md`
