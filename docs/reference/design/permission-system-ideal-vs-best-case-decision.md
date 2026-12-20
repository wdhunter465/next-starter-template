---
Doc Type: Reference
Audience: Product Authority, CMO, Engineering, Operations
Authority Level: Controlled
Owns: The consolidated choice between the ideal and the best-case design for the content permission system, with cost, risk and roadmap (#5774 / #5862)
Does Not Own: The designs it summarizes (#5785, #5786, #5795, #5818), any Production schema change, or the Go to implement
Canonical Reference: /docs/reference/website/lou-gehrig-rights-privacy-publication-review.md
Related Issues: #5862, #5774, #5785, #5786, #5795, #5818, #5797, #5752
Last Reviewed: 2026-12-10
---

# Permission system: ideal vs best-case, and roadmap (#5862)

## Purpose

Product Authority asked on #5774 (2026-12-09) for two designs side by side and a roadmap, then decides: the **ideal** design (no cost or technology limit), the **best-case** design within today's LGFC technology and cost limits, and a roadmap of what ships now, which risks Product can accept or mitigate, and when the ideal is adopted as financing allows.

This page consolidates the merged designs. It adds no new design and decides nothing. Where a design page and this page differ, the design page wins and this page is corrected.

| Design page | Covers |
| --- | --- |
| `docs/reference/website/lou-gehrig-content-record-d1-design.md` (Master permit/deny authority, #5786) | One authority, the nine-outcome mapping, `resolveContentUseDecision`, convert-to-read inventory, test plan |
| `docs/reference/design/channel-scoped-conditional-permission-approvals-5785.md` | Channel conditions; Eig website-only |
| `docs/reference/design/content-record-owner-link-5818.md` | Owner link, owner agreements, `Multi`, propose-then-approve |
| `docs/reference/design/published-record-removal-5795.md` | Usage log, take-down, Instagram, risk roadmap for removal |

## Constraints that shape the best-case design

- The site is run by an individual at zero cost and is not monetized (#4368). Anything with a monthly fee needs Product Authority's cost decision.
- Zapier Free allows 100 tasks a month, and Facebook and Instagram posts run through Zaps (#5714). Buffer's free plan limits X and Pinterest.
- Backblaze reads are capped (about $1 a day, #5714), so photos are served through the Cloudflare `/api/photo-media` path.
- Tools cannot delete everywhere. Buffer deletes only inside Buffer. Facebook Pages in Zapier has no delete action. Instagram deletion is not available through the current tools (not verified against Meta's API).
- Production D1 changes follow Issue, PR, merge, pipeline (#5752). Agents do not write Production rows through the connector.
- Only Product Authority and named admins write permit or deny decisions. Automation may detect and propose, never decide.

## Requirement by requirement

Requirements are Product Authority's (#5774, roles comment, 2026-12-09). Each row gives the ideal design, the best-case design, and the cost or risk of staying with the best case.

| # | Requirement | Ideal | Best-case today | Cost or risk of best-case |
| --- | --- | --- | --- | --- |
| 1 | Two status columns (written permission, interim status), nine outcomes, interim override | Columns on a dedicated master `use_decision` record. Grants and evidence are inputs only | Additive columns on `permission_grants` or a companion table keyed to the grant (#5785); outcomes computed by `resolveContentUseDecision` (#5786) | Grants table grows. Two homes for status until the master table exists |
| 2 | Dated status: start, end, notes; past an end date falls back to pending | Dates on every status change, history kept, scheduled fallback evaluated at read time | `effective_from` and `effective_until` already exist on `permission_grants`; add notes. Fallback evaluated in the master function | No scheduler: a date passing changes the answer only on the next read, which is the intent |
| 3 | Owner linked to each record; `Multi`; lowest common denominator | `content_owners` and `content_owner_agreements`, record link, `content_item_owners` for `Multi` (#5818) | Same tables, built additively and in the same order (nullable `owner_id` first, `Multi` junction when first needed) | Backfill from `source_owner` and `rights_holder` needs admin confirmation. `Multi` logic lives in application code |
| 4 | Approved use by channel: ALL, Website Only, Social Only, extensible | `approved_use` on the master record; channels as data, new products added without code | `approved_use` on grants and agreements, with `permitted_website` and `permitted_social` kept consistent by a check constraint | Adding a channel means a column or a table change until channels become data |
| 5 | No-permission-needed records (LGFC-owned, public domain) are granted/granted | A flag on the record that sets both columns | Same flag; set by an admin or a deterministic importer rule, never by a guess | A wrong flag permits use. Needs an audit row for each setting |
| 6 | Minor flag | Dedicated column, report and sweep view | Dedicated column on the content record plus an admin list | Needs a person to set it. Unflagged minors are a residual risk |
| 7 | People in photos: owner permission, date, significance, who is pictured | Tag table with owner, date, significance and people, linked to the record | Tag fields on the existing photo tagging path; objections stop use through the same deny route | Free-text people need review. No automatic recognition (and none is proposed) |
| 8 | New record defaults pending/pending; existing inventory pending/granted | Default set by the master table on insert | Default set by the master function when no row exists; existing inventory backfilled once | One backfill through #5752. Until it runs, the default lives in code |
| 9 | One authority for permit and deny | A master table is the only writer and the only reader of decisions | `resolveContentUseDecision` is the only read path. A rogue-detector test fails CI when other code decides (#5786) | Authority is by test, not by schema, so it depends on the test staying in CI |
| 10 | Dated usage log: when and where a record was used, with platform post id or link | Append-only `publication_placements` written by the website publish path and the social send path | Extend placement history; store `external_id` on each successful send where the tool returns one (#5795) | Zapier and Buffer may not return an id. Posts before logging exist only in platform UIs |
| 11 | Revocation forward from a stated date; prior use stays unless the owner asks | Effective-dated decisions; the master denies from the date | Same, through `effective_until` and a dated denial row | Correct only once surfaces call the master (item 9) |
| 12 | Remove published records when asked or told | Platform delete APIs, a sweep job that proposes removals, owner notified | Master deny, website suppress, photo block, a checklist per platform, manual Instagram and Facebook, owner notified (#5795, runbook #5864) | Manual work and time; Instagram always needs a person under the current tools |

## Two designs, compared

| | Ideal | Best-case |
| --- | --- | --- |
| Shape | New master `use_decision` table; grants, evidence and owner agreements are inputs; full `publication_placements`; platform delete APIs; sweep job | Extend `permission_grants` and add owner tables additively; one shared function; placements from existing history plus `external_id`; manual take-downs |
| Cost | Meta and X API access and review, likely a paid Zapier plan or direct integrations, larger migration | Engineering time only; no new subscription |
| Risk | Largest migration; moves authority from a built table to a new one | Two homes for status for a while; manual removal; authority held by a test |
| Reversible | Harder. A new authority replaces the old | Yes. Additive tables and columns; stop using them to roll back |
| Delivers requirements 1 to 12 | Yes, with automation | Yes, with manual steps for removal and for any channel without an id |

The best-case design is a strict subset of the ideal: every best-case table, column and function is also needed by the ideal design. Building the best case first does not block the ideal.

## Roadmap

| When | Move | Risk reduced | Needs |
| --- | --- | --- | --- |
| Done | Eig grant website-only in Production and Dev (#5797). Rights policy updated (#5784). Master, channel, owner and removal designs merged | Wrong social authority for Eig recorded | Merged |
| Now (no Go needed) | Interim social guard for Eig (#5865). Removal runbook (#5864). Docs below the policy owner (#5863). This page (#5862) | Eig content reaching social. Unplanned take-down work | Documentation and one script |
| Next (Go and #5752) | Schema: status columns, dates, approved use, minor flag, owner tables, nullable links. Then `resolveContentUseDecision` and the rogue-detector test. Then convert surfaces in groups. Then store `external_id` on send | One authority. Nothing circumvents a deny | Product Authority's choice below, a Go on #5786, one migration Issue per step |
| Later (cost) | Paid Zapier or direct Meta and X delete APIs. Owner-change proposal inbox in the admin screens | Fewer manual take-downs. Owner terms applied without hand edits | Subscription or API review; Product Authority cost approval |
| Ideal | Master `use_decision` table, full `publication_placements`, Instagram delete through Meta's API, an automated sweep that proposes removals for a person to approve | The manual gaps | Financing, API review, and a decision that the migration is worth it |

Triggers for adopting the ideal: social volume reaches the 2027 ramp (daily from 2027-05-01, hourly on 2027-06-02, #5714) and manual take-downs become a recurring cost; a platform account is added; or the number of owners and agreements makes hand updates impractical.

### Risks Product can accept or mitigate

| Risk | Accept | Mitigate |
| --- | --- | --- |
| Authority held by a test, not by schema | Short term | The rogue-detector test runs on every pull request; it is the first thing built after the function |
| Eig social exclusion not enforced in code until the master exists | No | #5865 rejects Eig-attributed or Website Only content before posting |
| Instagram and Facebook removals are manual | Yes, at current volume | Runbook (#5864), master deny stops reuse, record each removal with a date and link |
| Posts made before logging have no id | Yes | Time-boxed search of platform UIs; note the residual risk on each removal Issue |
| A wrong no-permission-needed flag permits use | No | Audit row on every setting; admin only |
| Condition-as-denial (#4593) still blocks channel-matrix permits on evidence rows | Yes, while grants carry channel conditions | Keep migration 0087 as the restrictive path until Product Authority models it; do not drop its triggers in the first migration (#5785) |

## The decision for Product Authority

**Decided (Product Authority, 2026-12-20, in session, #5862): option B, the ideal design now, stands.** The master `content_use_decision` table is the authority and the design evolves away from extending `permission_grants`. The recommendation below (best-case now) and the 2026-12-18 note from #5928 are superseded. The plan is #6042. The options stay below as the record of what was weighed.

Choose one:

1. **Best-case now, ideal when a trigger is met (recommended).** Approve building the additive schema, the shared function and the rogue-detector test, in separate Issues, each through #5752. Nothing in it prevents the ideal later.
2. **Ideal now.** Approve the larger migration and the cost items. Expect a longer path to the first working guard.
3. **Hold.** Keep the interim guards only (#5865, the runbook). The pending and Website Only rules stay enforced by hand.

Consequences of each are in the tables above. Whichever is chosen, a Go on #5786 and a migration Issue per step are still required before any schema or code change. This page grants neither.
