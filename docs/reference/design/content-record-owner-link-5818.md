---
Doc Type: Reference
Audience: Product Authority, CMO, Operations, implementation agents
Authority Level: Controlled
Owns: Design for content-record owner links and owner-agreement fields in D1 under #5774 / #5818
Does Not Own: Production migrations, runtime enforcement Go, channel matrix (#5785), master API (#5786), or removal sweep (#5795)
Canonical Reference: /docs/reference/website/lou-gehrig-rights-privacy-publication-review.md
Related Issues: #5818, #5774, #5785, #5786, #5795, #4526, #5095, #5752
Last Reviewed: 2026-12-09
---

# Content-record owner link and owner agreements (#5818)

## Purpose

Product Authority decided on 2026-12-09 (#5774): **each content record links to its owner**. Where that owner has a current agreement (status, approved use, start and end dates, Issue reference), a record under that owner **can be set from it**. The **two columns on the record still decide use**. Unknown owner, or owner with no agreement → **pending/pending**. Multiple owners (`Multi`) → **lowest common denominator**.

PA asked Cursor to place the owner record and agreement fields in D1 (building on `rights_evidence` and migrations **0059** / **0061**) and to say whether an owner-agreement change updates linked records automatically or by person approval. PA recommendation: **propose updates that a person approves** (Product Authority and named admins write decisions; never automation alone).

This page is the design. It does **not** authorize a Production D1 write. Implementation needs its own Issue, allowlist, and Go (#5752 when schema is required).

## What already exists (reuse, do not reinvent)

| Existing | Role for owner-link |
| --- | --- |
| `content_items.source_owner` (0042) | Free-text owner string on the found item — **not** a durable owner id |
| `content_items.permission_exchange_id` (0084 / 0085) | Link to correspondence for that item |
| `rights_evidence.rights_holder` (0059) | Holder name on an evidence row; append-only evidence, not the owner master |
| `rights_evidence.usage_decision` (0061) | Per-evidence usage vocabulary — **not** the two-column record decision |
| `permission_exchanges` / `permission_messages` (0085 / #4526) | Correspondence archive per source / rights holder |
| `permission_grants` (0093 / 0103 / #5785) | Party-scoped channel grants (`cmg` / `mlb` / `yankees` / `eig`); `scope_type` already includes `source_owner` and `content_item` |
| Master API shape (#5786) | Already returns `ownerLink: string \| 'Multi'` |

**Finding:** there is **no** first-class `owners` (or equivalent) table today. `source_owner` and `rights_holder` are labels. Stakeholder **agreements that bind channels** already belong on `permission_grants` (#5785). Record-level two-column decisions belong with the master use path (#5786), not rewritten into `rights_evidence.conclusion`.

## Design decision (proposed)

### 1. Owner master (new table)

Add a durable **`content_owners`** table (name final at implementation):

| Column | Meaning |
| --- | --- |
| `id` | Stable owner id (what records link to) |
| `display_name` | Operator-facing name |
| `owner_kind` | e.g. `person` / `estate` / `publisher` / `repository` / `organization` / `unknown` |
| `contact_notes` | Non-secret operator notes (no credentials) |
| `created_at` / `updated_at` | Audit |
| `created_by` | Admin identity string |

Unknown owner is **not** a row: the content record leaves `owner_id` null and stays pending/pending until an admin sets an owner or an explicit unknown-handled workflow Product Authority approves later.

### 2. Owner agreement (current terms on the owner)

Add **`content_owner_agreements`** (append-only current + history), or an append-only pattern matching `permission_grants`:

| Column | Meaning |
| --- | --- |
| `id` | Agreement row id |
| `owner_id` | FK → `content_owners` |
| `status` | `granted` / `pending` / `denied` / `none` (maps to seeding column 1 when applied) |
| `approved_use` | `ALL` / `Website Only` / `Social Only` (aligns with #5785) |
| `effective_from` / `effective_until` | Inclusive window; null until = open-ended |
| `source_issue` | GitHub Issue reference (text), required when status is granted/denied |
| `exchange_id` | Optional FK → `permission_exchanges` |
| `grant_id` | Optional FK → `permission_grants` when the agreement is the same party grant |
| `terms_text` / `credit_wording` | Operator copy |
| `recorded_by` / `recorded_at` | Admin audit |
| `superseded_at` | Set when a newer agreement row replaces this one (history kept) |

**Why not only `rights_evidence`?** 0059/0061 evidence rows are **per evaluation of a content item**, append-only, and mix license text with conclusions. An **owner agreement** is a standing terms object that many records may share. Stuffing it into `rights_evidence` would either duplicate per item or overload evidence semantics PA already separated from LGFC conclusions (0055).

**Why not only `permission_grants`?** Grants are **party + channel** instruments (#5785) and already cover Eig/CMG-style stakeholders. Keep them as the channel-condition authority. Owner agreements are the **human/estate/publisher standing** that may **seed** record columns and may **point at** a grant via `grant_id` when the stakeholder is also a `permission_grants.party`.

### 3. Record → owner link

On the content record (preferred: `content_items` additive columns; photos/inventory join as implementation defines):

| Column | Meaning |
| --- | --- |
| `owner_id` | Nullable FK → `content_owners` |
| `owner_link_mode` | `single` / `multi` (default `single`) |
| `owner_link_note` | Optional |

For **`Multi`**: junction table **`content_item_owners`** (`content_item_id`, `owner_id`, `ordinal`) with at least two rows. Master read (#5786) sets `ownerLink = 'Multi'` and takes the **strictest** linked owner outcome (LCD) across agreements **and** any channel exclusions from linked grants.

The **two columns on the record** (`written_permission` / `interim_status` or their chosen storage under #5786) remain the decision inputs. Owner agreement never silently overrides a record column an admin already set.

### 4. Seeding from owner agreement → record columns

When an admin links a record to an owner that has a **current** (non-superseded, in-window) agreement:

1. UI shows a **proposed seed**: column 1/2, `approved_use`, credit, effective dates, from the agreement (and grant channel flags when `grant_id` is set).
2. A **person** (Product Authority or named admin) must **Accept** before columns change.
3. Accept writes the record columns (and appends an audit / `content_inventory_events` or editorial audit row). Decline leaves the record as-is (typically pending/pending).

Unknown owner or `status = none` / no current agreement → no seed; record stays pending/pending.

### 5. When an owner agreement changes

**Recommendation (matches PA):** do **not** auto-rewrite linked records.

| Event | System behavior |
| --- | --- |
| New agreement row supersedes prior | Prior row gets `superseded_at`; new row is current |
| Linked records with columns seeded from the old agreement | Queue **proposed updates** (one row per record) in an admin inbox / `owner_agreement_change_proposals` |
| Admin reviews proposal | Accept → update that record’s columns + audit; Reject → leave record; Dismiss with reason |
| Denial / revocation effective date | Master deny forward (#5786); removal sweep design stays #5795 — proposals still need person confirmation before column rewrite |

Automation may **detect and propose**. Automation must **not** set permit/deny columns or call social delete.

## Relationship to sibling designs

| Issue | Boundary |
| --- | --- |
| #5785 | Channel conditions on `permission_grants`; Eig website-only |
| #5786 | Single `resolveContentUseDecision` including `ownerLink` |
| #5795 | Placement log + take-down after deny |
| #5784 | Controlled rights **policy** wording (operator table) — not D1 |
| #5818 (this) | Owner entity, agreement fields, link + propose/approve seed path |

## Migration sketch (Development first; not in this PR)

| Step | Change | Note |
| --- | --- | --- |
| A | Create `content_owners` | Additive |
| B | Create `content_owner_agreements` (+ optional proposals table) | Append-only / supersede pattern |
| C | `ALTER TABLE content_items ADD COLUMN owner_id` (+ mode) | Nullable; no rebuild |
| D | Optional `content_item_owners` for Multi | Only when Multi is first needed in data |
| E | Backfill owners from distinct `source_owner` / `rights_holder` as **draft** rows | Admin confirms before links go live |
| F | Wire admin UI seed + proposal inbox | After schema Go |

Rollback: drop new tables only in Development; Production rollback is “stop using columns” + leave additive tables (no destructive drop without PA).

## Cursor review answers (PA questions on #5774)

1. **Where do owner + agreement fields live?** New `content_owners` + `content_owner_agreements`, linked from the content record; optional `grant_id` / `exchange_id` into existing `permission_grants` / `permission_exchanges`. **Not** as the primary home inside `rights_evidence` (0059/0061 stay evidence-per-item).
2. **Auto-update on agreement change?** **No.** Propose per linked record; person approves. Matches PA: decisions are written by Product Authority / named admins only.

## Acceptance for this design Issue

- [x] Tables/columns for owner + agreement named
- [x] Single vs `Multi` link described
- [x] Agreement-change path = propose → person approve
- [x] Interaction with #5785 / #5786 / #5795 and `rights_evidence` / `permission_grants` stated
- [x] Explicit: no Production Go in this Issue

## Build status

- Dark schema: migration `0116_content_owners_5818.sql` (#6045). Tables `content_owners`, `content_owner_agreements` (append-only supersede), `content_item_owners`; nullable `content_items.owner_id`. No reader, writer, backfill, or Production apply until Product Authority approves #6045 via #5752.
