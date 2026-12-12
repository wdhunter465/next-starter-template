---
Doc Type: Reference
Audience: Product Authority, CMO, Engineering, Operations
Authority Level: Controlled
Owns: Design for finding and removing published records across website and social when denied/revoked (#5774 / #5795)
Does Not Own: Production schema, platform API credentials, or Go to automate take-downs
Canonical Reference: /docs/how-to/website/takedown-soft-delete-and-recovery.md
Related Issues: #5795, #5774, #5496, #2919, #5786, #5752
Last Reviewed: 2026-12-09
---

# Published-record removal across website and social (#5795)

## Authority

Product Authority on #5774 (2026-12-09): **removal of published records is a requirement.** When LGFC is asked or told to remove a record, or a denial takes effect on a stated date, LGFC must find every place the record was published (from the usage log) and remove it quickly, with the owner notified. Covers the website and every social platform. Engineering must present **ideal** vs **best-case within current cost limits**, including Instagram where tools cannot delete natively.

Revocation / deny applies **immediately everywhere** on the next read (#5774). Only Product Authority and named admins write decisions.

## Existing pieces (do not reinvent)

| Piece | What it does today | Gap vs PA ask |
| --- | --- | --- |
| `POST /api/admin/editorial/suppress` + how-to `takedown-soft-delete-and-recovery.md` | Soft-archives a `content_inventory` row; audit fields; email SLA | Website inventory only; does not fan out to social platforms or photos |
| `rightsClearedClause` (`rights-hold.ts`) | Fail-open display; excludes `blocked` / `copyright_restricted` | Setting blocked stops **new** photo reads; does not delete past social posts |
| `content_inventory_placement_history` + `content_inventory_events` | Intended usage log for Club Home / inventory | Incomplete for social permalinks / Buffer / Zapier delivery IDs |
| Social queue (`data/social-post-queue.json`, ops scripts) | Hand allowlist + draft/queue | No durable “post ID on platform X” after send |
| Master deny (#5786 / PR #5789) | Designed `decideUse` — not shipped | Required before automated re-use blocking is trustworthy |

## A. Find everywhere it was published

### Ideal usage log

One append-only `publication_placements` (name TBD) keyed by content/photo id:

- `channel` (`website`, `social_media`, …)
- `platform` (`site`, `facebook`, `instagram`, `x`, `pinterest`, …)
- `external_id` (platform post id / URL when known)
- `placed_at`, `removed_at`, `removal_method` (`api`, `manual`, `suppress`)
- `operator` / notify target

Writers: website publish path, social send path (after successful Zapier/Buffer/API), suppress/remove path.

### Today’s gaps (must list on every removal ticket)

1. **Social permalinks** after Zapier/Buffer succeed are not systematically stored in D1.
2. **Instagram / Facebook** Graph post IDs are not captured on send.
3. **Photo** use on social may bypass inventory placement history.
4. **Historical** posts before logging exist only in platform UIs / Buffer history.
5. **Email / Elfsight / embeds** may reference media without a placement row.

## B. Ideal design

1. **Trigger:** admin sets master deny / `revoked` / dated denial effective (two-column model on #5774), or intake (#5496) closes with “remove”.
2. **Discover:** query usage log + known URL patterns for that id.
3. **Website:** call existing suppress (inventory) and/or set photo `rights_status=blocked` so `rightsClearedClause` stops serving; purge edge caches for `/api/photo-media/<id>`.
4. **Social:** for each placement with `external_id`, call platform delete API; mark `removed_at`.
5. **Notify:** email owner/requester + internal admin log (SLA aligned with takedown how-to: acknowledge ≤5 business days; complete ≤30 days unless escalated).
6. **Block re-use:** all surfaces call master `decideUse` — deny wins; queue builders skip denied ids.
7. **Audit:** irreversible history of request → placements found → actions → notify.

## C. Best-case within current cost limits

Constraints: Zapier Free task caps, Buffer free/API limits, no Instagram delete via current tool chain, B2 download cap (use Cloudflare `/api/photo-media` only).

| Channel | Automated now | Operator fallback |
| --- | --- | --- |
| Website inventory | **Yes** — `editorial/suppress` | Confirm URL gone |
| Website photos | **Partial** — set `blocked` / `copyright_restricted` | Confirm photo-media 404/empty |
| X / Pinterest via Buffer | **Maybe** — if Buffer API delete available on plan; else manual in Buffer UI | Paste permalinks from send log / Buffer |
| Facebook via Zapier | **No reliable delete Zap** on Free | Manual in Meta Business Suite; record evidence URL |
| Instagram | **Cannot delete via Zapier/Buffer tools** | Manual in Instagram app/Meta; screenshot + note; master deny prevents reshare |
| Historical unknown posts | Search platform UIs by date/caption/photo | Time-box; document residual risk |

**Best-case playbook (current stack):**

1. Master deny / blocked photo / suppress inventory (same day).
2. Generate a **removal checklist** Issue from known queue history + placement rows (even if incomplete).
3. Operator completes Instagram/Facebook/manual rows; checks `removal_method=manual`.
4. Notify requester that website is cleared and social take-downs are in progress / done, listing any residual platform posts still being worked.

**Upgrade triggers (cost):** paid Zapier or direct Meta/X APIs with delete scope; store `external_id` on every successful send; Buffer team plan if delete API requires it.

## D. Ordering vs master authority

- Do **not** ship auto social-delete jobs until #5786 master deny is live and social send writes placement rows.
- #5784/#5785/#5786 docs PRs (#5787–#5789) are prerequisites for coherent channel + master semantics.
- #5496 intake/log can proceed in parallel for request recording; fan-out removal depends on this design + Go.

## Instagram-specific

- Native delete is **manual-only** under current tools.
- Controls that still satisfy PA “stop use”:
  - Master deny / photo blocked → no new posts, no photo-media for members/social builders.
  - Checklist + owner notify with timestamps.
  - Optional “do not reshare” flag on the content row (admin visible).
- Ideal later: Meta Content Publishing API with delete permission and stored IG media ids.

## Risk roadmap (for Product Authority)

| Horizon | Move | Risk reduced | Cost / dependency |
| --- | --- | --- | --- |
| Now | Master deny + website suppress + photo block + operator social checklist | Stops new use; clears site | Docs/PRs #5787–#5789; ops time |
| Near | Store platform post id/URL on successful send | Discoverability for take-down | Small schema + send-path change; #5752 |
| Near | Eig grant website-only (#5797) | Stops wrong social=1 authority | Append-only grant; #5752 |
| Mid | Paid Zapier or direct Meta/X delete APIs | Fewer manual Facebook/X deletes | Subscription / API review |
| Later | Instagram delete via Meta API + stored media ids | Close the largest manual gap | App review, tokens, cost |
| Later | Full `publication_placements` + automated sweep job | Ideal PA requirement met | Master deny live first |

Residual risk until Mid/Later: historical posts without ids; Instagram always needs a human under the current tool stack.

## Implementation gate

Design only. Schema, send-path instrumentation, and any automation need Issue → PR → merge → #5752 (and Production Go where required). No connector writes from agents.

## Build status

- Dark schema: migration `0117_publication_placements_5795.sql` (#6046). Append-only placements log with asset key, channel/platform, external id/url, and one-shot removal fields. No writer, backfill, or send-path change. Production apply needs Product Authority approval on #6046 via #5752.

## Acceptance map

| AC | This note |
| --- | --- |
| Ideal vs cost-limited | Sections B and C |
| Instagram manual path | Section Instagram-specific + table |
| Usage-log gaps | Section A |
| Dependency on master deny | Section D |
| Owner-notify path | Ideal step 5 + SLA pointer to takedown how-to |
