---
Doc Type: Reference
Audience: Product Authority, CMO, Operations, implementation agents
Authority Level: Controlled
Owns: Design for channel-scoped conditional permission approvals (first case: Eig *Luckiest Man* website-only) under #5774 / #5785
Does Not Own: Production migrations, runtime enforcement Go, or the single master permit/deny API (#5786)
Canonical Reference: /docs/reference/website/lou-gehrig-rights-privacy-publication-review.md
Related Issues: #5785, #5774, #5226, #5786, #5784, #4569, #5752
Last Reviewed: 2026-12-09
---

# Channel-scoped conditional permission approvals (#5785)

## Purpose

Product Authority's 2026-12-09 decision (#5774) requires approvals **with conditions**, scoped by channel. First required case: Jonathan Eig asked that content from *Luckiest Man* be used on the **website only**, with **no social media posting** (#5226).

This page is the design. It does not authorize a Production D1 write. Implementation needs its own Issue, allowlist, and Go (#5752).

## Problem with today's model

| Mechanism | What it does today | Conflict with #5774 |
| --- | --- | --- |
| `rights_evidence.has_conditions` + triggers in `migrations/0087_rights_evidence_conditions_4593.sql` | Any condition forces `usage_decision = deny` and blocks `final_status = permitted` | Conditions must be able to **permit some channels** and deny others, not blanket-deny |
| `content-permission-status.ts` | Treats `hasConditions` as denial for final status | Same |
| `permission_grants.permitted_website` / `permitted_social` (`migrations/0093` / `0103`) | Channel flags already exist on party grants | **Right shape** for Eig; must become the authority for party channel conditions |
| Eig row in `0103` | Inserted with `permitted_website = 1` **and** `permitted_social = 1` | Contradicts #5774 website-only; needs a revoke+new grant (append-only) after Go |
| `content_item_party_grants` view in `0103` | Computes cmg/mlb/yankees channel status; **does not include `eig`** | Eig channel coverage is recorded but not folded into `content_item_permission_status` |
| Social draft schedule | Manually excludes Eig sources | Correct for drafts; runtime queue must not rely on manual exclusion alone |

## Design decision (proposed)

**Primary store for stakeholder channel conditions:** `permission_grants` (already channel-aware).

**Do not** use `rights_evidence.has_conditions` as the long-term home for “permit website, deny social.” Keep 0087's meaning for **restrictive** conditions that are not channel permits (territory/duration/usage caps that Product Authority still treats as denial until modeled). Credit wording stays `usage_basis = free_use_credit` / `credit_wording`, not `has_conditions`.

### Master read shape (feeds #5786)

For `(content_item_id | photo_id, channel)` return:

```text
{ decision: 'permit' | 'deny' | 'pending',
  writtenPermission: 'granted' | 'pending' | 'denied',  // column 1
  interimStatus: 'granted' | 'pending' | 'denied',       // column 2
  approvedUse: 'ALL' | 'Website Only' | 'Social Only',
  ownerLink: string | 'Multi',
  pending: boolean,
  excluded_channels: string[],
  credit_wording: string | null,
  effective_from: string | null,
  effective_until: string | null,
  identifiesMinor: boolean,
  basis: 'permission_grant' | 'rights_evidence' | 'default' }
```

`decision` is derived from the nine-row table on #5774 / the rights policy page
(not from “no row = permit”). **New records default pending/pending → deny
(do not use).** Existing inventory pending/granted; LGFC-owned granted/granted.
Channel exclusion (`Website Only` on social) is always deny for that channel.
Owner `Multi` = lowest common denominator across linked owners.

### Two design options (for Product Authority)

**Best-case within current cost (extend `permission_grants` + views):**

- Add columns (or companion table keyed by grant id): `written_permission`,
  `interim_status`, `approved_use`, `owner_link`, `effective_from` /
  `effective_until`, `identifies_minor`, notes.
- Keep `permitted_website` / `permitted_social` as the channel matrix derived
  from `approved_use` (or keep both with a check constraint).
- Usage log / removal: reuse / extend placement history; social send must start
  storing platform post id/URL when tools allow — see #5795.
- Risk: grants table grows; Multi-owner LCD needs application logic; Instagram
  delete stays manual (#5795).

**Ideal:**

- Separate master `use_decision` (or equivalent) as in #5786, with grants and
  evidence as inputs only; full `publication_placements` log; API deletes where
  licensed; risk roadmap in #5795.

### Eig website-only (first case)

1. **Data correction Issue #5797 (separate Go via #5752):** revoke the current
   Eig grant (`permitted_social = 1`) and append a new approved grant:
   `permitted_website = 1`, `permitted_social = 0`, `approved_use = Website Only`,
   terms/credit from #5226.
2. **Until #5797 lands:** keep Eig sources out of social drafts/queues manually;
   do not treat `0103` social=1 as posting authority.
3. **View update:** extend `content_item_party_grants` / `content_item_permission_status`
   so `eig` participates like cmg/mlb/yankees.
4. **Call sites that must read channel before select:**
   - Social edition / queue builders
   - Club Home / library / inventory gate when enabled (#4569)
   - Admin rights-review (channel matrix + two columns)

### Migration sketch (Development first; not in this PR)

| Step | Change | Note |
| --- | --- | --- |
| A | Revoke+insert Eig grant (website only) | Append-only; Production via #5752 |
| B | Rebuild/extend party-grant views to include `eig_*` channel columns | Same pattern as 0103 |
| C | Optional: `rights_evidence.condition_kind` (`deny_all` \| `channel_matrix`) later | Only if operators must encode channel matrices on evidence rows; prefer grants first |
| D | Do **not** drop 0087 triggers in the first migration | Avoid reopening blanket “territory/duration = deny” without Product Authority |

Rollback: revoke the new Eig row; restore prior grant only by appending another approved row if Product Authority directs (history stays).

## Call-site checklist (convert readers)

| Area | Path / surface | Check |
| --- | --- | --- |
| Social | Queue / cross-post / schedule → post | `permitted_social` (or master API) before enqueue |
| Website | Inventory gate / Club Home / library article | `permitted_website` when gate on |
| Admin | Rights review UI | Display website/social matrix from grants |
| Docs | Rights review model | Already updated under #5784; keep Eig example |

## Acceptance for this design Issue

- [x] Written design covering Eig website-only
- [x] Migration sketch vs 0087 conflict called out
- [x] List of social/website call sites
- [x] Separate child Issue for Eig grant correction: #5797 (Go + #5752 still required before Production write)

## Relationship to #5786

#5786 owns the single shared function and the “no rogue grant/deny” test. This page defines the **channel-condition data** that function must read first from `permission_grants`.
