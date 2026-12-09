---
Doc Type: Reference
Audience: Product Authority, Engineering, CMO, Operations
Authority Level: Controlled
Owns: Design for content-record owner link and owner-agreement fields in D1 under #5774 / #5818
Does Not Own: Production schema, migrations, shared-module Go, or master permit/deny implementation (#5786)
Canonical Reference: /docs/reference/website/lou-gehrig-content-record-d1-design.md
Related Issues: #5818, #5774, #5785, #5786, #5795, #5226, #5752
Last Reviewed: 2026-12-09
---

# Content-record owner link and owner agreements (#5818)

## Purpose

Product Authority on #5774 (2026-12-09) directed that each content record links
to its **owner**, that current owner agreements can **seed** the record’s
decision columns, and that two columns on the record still decide use. Unknown
owner / no agreement → **pending / pending**. Owner link `Multi` → lowest
common denominator across linked owners.

PA also asked where the owner record and agreement fields live in D1 (building
on `rights_evidence` and migrations `0059` / `0061`), and whether an owner-
agreement change updates linked records automatically or by person approval.
**Recommendation (this design):** propose updates for person approval.
Product Authority and named admins write decisions; never automation alone.

This page is design only. It does **not** authorize a Production D1 write,
migration apply, or `functions/_lib/` change. Implementation needs its own
Issue, allowlist, and Go (schema via #5752 when required).

## Existing pieces (do not reinvent)

| Piece | What it does today | Gap vs PA ask |
| --- | --- | --- |
| `content_items.source_owner` | Free-text owner name on the item | Not a durable owner id; no agreement terms; no Multi |
| `rights_evidence` (`0055`+) | Append-only evidence per content item; `0059` channel / rights_holder; `0061` `usage_decision` | Evidence about a finding, not the standing owner + agreement directory |
| `permission_grants` (`0093` / `0103`) | Append-only party grants with `permitted_website` / `permitted_social` | Party vocabulary is CMG/MLB/Yankees/Eig; not a general owner link on every content record |
| Two-column model (#5774 / rights policy / #5785) | `written_permission` × `interim_status` + `approved_use` + `ownerLink` in the **master read shape** | Columns are designed for the API; not yet named as D1 tables on the content record |
| Master API (#5786) | `resolveContentUseDecision` design | Reads owner link + two columns once they exist; does not invent them |

## Design decision (proposed)

Split three concerns:

1. **Owner directory** — who the rights/stakeholder owner is.
2. **Owner agreement** — the standing terms for that owner (channel matrix,
   credit, dates), append-only with revoke.
3. **Content-record decision columns** — the two columns + `approved_use` +
   `owner_link` that the master API reads; seeded from agreements, then
   person-approved.

`rights_evidence` stays the **evidentiary log** for a specific item (search,
license text, usage_decision). It does not become the owner directory.
`permission_grants` stays the **party channel-grant** store for blanket /
scoped party replies (Eig website-only, etc.). Owner agreements may *reference*
a grant id when the agreement is exactly that party grant; they do not replace
grants.

### A. `content_owners` (directory)

| Column | Type / notes |
| --- | --- |
| `id` | INTEGER PK |
| `owner_key` | TEXT UNIQUE — stable slug (`lgfc`, `eig`, `cmg`, email-or-org key) |
| `display_name` | TEXT NOT NULL |
| `owner_kind` | `individual` \| `organization` \| `estate` \| `lgfc` \| `unknown` |
| `party` | nullable TEXT — when this owner maps to a `permission_grants.party` value |
| `contact_notes` | TEXT — non-PII operational notes only in public-repo Issues |
| `created_at` / `updated_at` | TEXT ISO |

Unknown owner at ingest uses a reserved row `owner_key = 'unknown'` (or NULL
link on the content record — prefer explicit `unknown` for audit).

### B. `owner_agreements` (append-only standing terms)

One active agreement per owner at a time; history via revoke + insert (same
pattern as `permission_grants`).

| Column | Type / notes |
| --- | --- |
| `id` | INTEGER PK |
| `owner_id` | FK → `content_owners.id` |
| `status` | `proposed` \| `approved` \| `denied` \| `revoked` |
| `written_permission` | `granted` \| `pending` \| `denied` — seeds column 1 |
| `interim_status` | `granted` \| `pending` \| `denied` — seeds column 2 |
| `approved_use` | `ALL` \| `Website Only` \| `Social Only` |
| `permitted_website` / `permitted_social` | 0/1 — must match `approved_use` |
| `credit_wording` / `terms_text` | TEXT |
| `effective_from` / `effective_until` | TEXT ISO nullable |
| `permission_grant_id` | nullable FK → `permission_grants.id` when the agreement is that grant |
| `proposed_by` / `proposed_at` | TEXT |
| `decided_by` / `decided_at` | TEXT — Product Authority or named admin only for approve/deny |
| `revoked_at` / `revoked_reason` | nullable; revoke-only update |
| `notes` | TEXT |

Triggers: no DELETE; UPDATE only to move `proposed` → decided, or to revoke
once (mirror `permission_grants` revoke-only pattern).

**Seed path:** existing party grants (Eig after #5797, CMG/MLB/Yankees) can
create matching `content_owners` + `owner_agreements` rows that point at the
grant id. That is a later migration Issue, not this design PR.

### C. Content-record link and decision columns

Prefer a companion table (avoids another full `content_items` rebuild):

**`content_item_use_decision`** (1:1 with `content_items.id`)

| Column | Type / notes |
| --- | --- |
| `content_item_id` | INTEGER PK FK → `content_items.id` ON DELETE CASCADE |
| `written_permission` | `granted` \| `pending` \| `denied` NOT NULL DEFAULT `pending` |
| `interim_status` | `granted` \| `pending` \| `denied` NOT NULL DEFAULT `pending` |
| `approved_use` | `ALL` \| `Website Only` \| `Social Only` NOT NULL DEFAULT `ALL` |
| `owner_link` | TEXT NOT NULL — single `owner_key`, or literal `Multi` |
| `identifies_minor` | 0/1 NOT NULL DEFAULT 0 |
| `effective_from` / `effective_until` | nullable |
| `credit_wording` | nullable |
| `seeded_from_agreement_id` | nullable FK → `owner_agreements.id` |
| `decided_by` / `decided_at` | who last person-approved the row |
| `updated_at` | TEXT |

**Defaults (align #5774 / #5786):**

| Situation | Columns |
| --- | --- |
| New record, unknown owner / no agreement | pending / pending; `owner_link = unknown` or unset → treat as unknown |
| Existing inventory already in use | pending / granted until reviewed |
| LGFC-owned | granted / granted; `owner_link = lgfc` |
| Channel exclusion | `approved_use` + channel flags; master still denies excluded channel |

### D. Multi-owner

**`content_item_owners`** (junction)

| Column | Notes |
| --- | --- |
| `content_item_id` | FK |
| `owner_id` | FK |
| `role` | `primary` \| `additional` |
| PRIMARY KEY (`content_item_id`, `owner_id`) |

Rules:

- Zero owners → treat as unknown → pending / pending.
- One owner → `owner_link = that owner_key`; seed from that owner’s **approved**
  agreement when a person accepts the seed.
- Two or more → `owner_link = Multi`. Master (#5786) and any seed preview use
  **lowest common denominator** across each owner’s active approved agreement:
  - `written_permission` / `interim_status`: deny beats pending beats granted
    (strictest for use).
  - `approved_use`: intersection of channels (if any owner is Website Only,
    social is excluded).
  - `identifies_minor`: OR across owners/flags on the record.

The denormalized columns on `content_item_use_decision` still win for runtime
once a person has approved them; Multi LCD is how seeds and reviews are
proposed, not a silent auto-overwrite.

## Agreement-change path (person approval)

```text
1. Operator or agent proposes a new owner_agreements row (status = proposed)
   — or proposes edits as a new row that will supersede the active approved one.
2. Preview: for each linked content_item, show current columns vs proposed seed
   (including Multi LCD when applicable).
3. Product Authority or named admin approves or denies the agreement.
4. On approve: revoke prior active agreement for that owner; set new row approved.
5. Linked content rows do NOT auto-update.
6. For each affected content_item, create a proposed column patch (admin queue
   or Issue checklist). A person applies (writes) the new
   content_item_use_decision values, or explicitly keeps the old ones with a note.
7. Master API reads only the person-written content_item_use_decision row
   (+ grants / evidence as in #5785 / #5786 read order).
```

Never: a cron, connector, or grant insert alone flipping live content columns.

Revocation / dated denial still applies **forward** on the next master read once
the person-approved content row (or grant revoke) is in place (#5774 / #5795).

## Interaction with sibling designs

| Issue / doc | Relationship |
| --- | --- |
| #5785 channel conditions | `approved_use` + `permitted_*` on agreements and content rows; Eig website-only remains a grant correction (#5797) that can seed an Eig owner agreement |
| #5786 master API | Reads `content_item_use_decision` first (two columns, owner link, approved_use), then channel flags / grants, then restrictive `rights_evidence` |
| #5795 removal | Owner notify uses `content_owners` / agreement contact path; removal still driven by master deny + placement log |
| `rights_evidence` 0059/0061 | Continues as per-item evidence + `usage_decision`; may *inform* a proposed seed; does not own the directory |
| `permission_grants` | Party channel authority; optional `permission_grant_id` on agreements |

## Migration sketch (Development first; not in this PR)

| Step | Change | Note |
| --- | --- | --- |
| 1 | Create `content_owners`, `owner_agreements`, `content_item_owners`, `content_item_use_decision` | Additive; append-only triggers on agreements |
| 2 | Seed `lgfc` and `unknown` owners; optional map from existing `permission_grants.party` | No silent content-column writes |
| 3 | Backfill `content_item_use_decision` defaults only (pending/pending or inventory pending/granted per #5774) | Person review queue for non-default |
| 4 | Wire master module (#5786) to read the companion table | Separate Go |

Rollback: drop new tables/views in reverse order; no change to existing
`rights_evidence` / `permission_grants` row semantics.

## Implementation gate

- **No Production Go** on this Issue.
- No migrations, no `functions/_lib/` writes, no connector D1 writes from this
  design.
- Follow-up implementation Issue(s) after Product Authority / Engineering
  review of this page; Production schema via #5752.

## Acceptance map (#5818)

| AC | This note |
| --- | --- |
| Tables/columns for owner + agreement | Sections A–C |
| One owner or `Multi` | Section D |
| Agreement change → propose → person approve | Section “Agreement-change path” |
| Interaction with #5785 / #5786 / #5795 / evidence / grants | Section “Interaction” |
| Explicit: no Production Go | Section “Implementation gate” + header |
