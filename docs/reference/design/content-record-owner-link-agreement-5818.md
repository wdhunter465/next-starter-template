---
Doc Type: Reference
Audience: Product Authority, CMO, Engineering, Operations
Authority Level: Controlled
Owns: Design for linking each content record to its owner and for storing owner-agreement fields in D1 (#5774 / #5818)
Does Not Own: Production schema, migrations, shared-module code, admin UI, or Go to automate agreement changes
Canonical Reference: /docs/reference/website/lou-gehrig-content-record-d1-design.md
Related Issues: #5818, #5774, #5785, #5786, #5795, #5784, #5752, #4526
Last Reviewed: 2026-12-09
---

# Content-record owner link and owner agreement fields (#5818)

## Authority

Product Authority on #5774 (2026-12-09): **add the owner link.** Each content record links to its owner. Current owner agreements can seed record columns. The two columns on the record still decide use. Unknown owner / no agreement → pending/pending (do not use for new records). **Multi** → lowest common denominator across owners.

PA also asked Cursor to cover: where the owner record and agreement fields live in D1 (building on `rights_evidence` and migrations `0059` / `0061`), and whether an owner-agreement change updates linked records automatically or by person approval. PA recommendation (adopted here): **propose updates for person approval** — Product Authority and named admins write decisions; never automation alone.

This page is design only. It does **not** authorize a Production D1 write, a `functions/_lib/` change, or an admin UI. Implementation needs its own Issue, allowlist, and Go (#5752 when schema is required).

## Problem with today's model

| Mechanism | What it does today | Gap vs #5774 / #5818 |
| --- | --- | --- |
| `content_items.source_owner` (TEXT) | Free-text owner name on the found-item row | Not a durable owner identity; no agreement fields; no Multi link |
| `rights_evidence.rights_holder` (`0059`) | Per-evaluation holder name on evidence | Evidence of a review, not the standing owner register |
| `rights_evidence.usage_decision` (`0061`) | permit / deny / hold on an evidence row | Per-evaluation triage; not the two-column use decision or owner agreement |
| `permission_grants` (`0093` / `0103` / `0112`) | Append-only party grants (cmg/mlb/yankees/eig) with channel flags | Stakeholder **party** grants, not per-content **owner** register; `scope_type = source_owner` matches a string, not an owner id |
| Master design (#5786) | `ownerLink: string \| 'Multi'` on proposed `resolveContentUseDecision` | Named in the API shape; **no table** yet that stores the link or Multi set |
| Channel design (#5785) | `owner_link` column proposed on extended grants / use_decision | Deferred storage details to this Issue |

## Design decision (proposed)

### 1. Owner register (new table)

**Ideal (and recommended):** a small append-friendly owner register, separate from `permission_grants` (parties) and from `rights_evidence` (evaluations).

Proposed name: `content_owners` (final name at implementation).

| Column (proposed) | Role |
| --- | --- |
| `id` | Stable owner key |
| `display_name` | Operator-facing name |
| `kind` | `person` \| `organization` \| `estate` \| `unknown` (vocabulary final at implementation) |
| `contact_ref` | Optional pointer into permission communications (#4526) — exchange/message ids, not raw email in public docs |
| `notes` | Operator notes |
| `recorded_at` / `recorded_by` | Audit |
| `superseded_by` / `superseded_at` | Optional replace-without-delete (same pattern as content layers) |

**Do not** overload `permission_grants.party` for arbitrary content owners. Parties stay CMG / MLB / Yankees / Eig (and future named stakeholders). Owners of individual photos/texts are a different set.

**Best-case within current cost (if PA rejects a new table for v1):** store a structured `owner_id` / `owner_link` on the use-decision surface first (see §3) and keep a thin `content_owners` stub with only `id` + `display_name` until agreements need first-class rows. Prefer the register early so Multi and agreement history have a stable key.

### 2. Owner agreements (new table or append-only child)

Agreements are **dated authority about what that owner allows**, not the two-column use decision on a single content row.

Proposed name: `content_owner_agreements` (or `owner_agreements`).

| Column (proposed) | Role |
| --- | --- |
| `id` | Agreement row id |
| `owner_id` | FK → `content_owners.id` |
| `status` | `active` \| `superseded` \| `revoked` (append-only revoke) |
| `written_permission` | `granted` \| `pending` \| `denied` — seeds column 1 when applied to a record |
| `interim_status` | `granted` \| `pending` \| `denied` — seeds column 2 when applied |
| `approved_use` | `ALL` \| `Website Only` \| `Social Only` (aligns #5785) |
| `effective_from` / `effective_until` | Dates |
| `credit_wording` | Required credit when free-use-credit |
| `terms_text` / `evidence_ref` | Pointer to exchange / `rights_evidence` / document id — not a full letter dump in public Issues |
| `recorded_at` / `recorded_by` | Audit |
| `revoked_at` / `revoked_reason` | Append-only end |

**Seeding from current agreements:** operators (or a one-time import Issue) create agreement rows from known standing replies (for example Eig website-only already lives as a `permission_grants` party row after #5797 — that remains the **party** grant; the owner register may still hold “Jonathan Eig” as a content owner for Eig-sourced items, with the party grant remaining the channel authority for that stakeholder).

**Relation to `rights_evidence` (`0059` / `0061`):**

- Keep writing evaluation evidence as today (`channel`, `rights_holder`, `usage_decision`, etc.).
- When an evaluation cites an owner agreement, store `owner_agreement_id` (nullable FK) on the new evidence row or in notes/metadata at implementation — **additive**, never rewrite old evidence.
- `usage_decision` on evidence stays triage for the evaluation log; the master (#5786) still decides permit/deny for product surfaces.

### 3. Link from content record → owner(s)

**Primary link (recommended):** on the master use-decision store (best-case: extended grant/use row from #5785; ideal: dedicated `use_decision` from #5786):

- `owner_link` = single `content_owners.id` **or** the sentinel `Multi`.

**When `owner_link = Multi`:** a junction table `content_item_owners` (names TBD) lists every linked `owner_id` for that content item (or photo). Master LCD = strictest outcome across linked owners’ applied two-column + channel results (#5786).

**Fallback for unknown / no agreement:**

- No owner link, or owner with no active agreement → treat as **pending / pending** for **new** records (do not use), matching rights policy / #5784.
- Existing inventory defaults remain pending/granted until reviewed (#5786 defaults table).

**Do not** make `content_items.source_owner` the authority. Keep it as discovery text; map to `content_owners` when known.

### 4. When an owner agreement changes

**Adopted rule (PA recommendation):** automation **proposes**; a person **approves**.

```text
1. New agreement row appended (or prior row revoked + new row) on content_owner_agreements.
2. System lists linked content items / photos (via owner_link + Multi junction).
3. System opens a review queue / admin proposal: “apply agreement A to N records”
   with per-record proposed two-column + approved_use values.
4. Product Authority or named admin accepts, rejects, or edits each proposal.
5. Only then append/update the use-decision surface (append-only where that store is append-only).
6. If apply produces deny / revocation effective now → removal path (#5795) uses master deny.
```

**Never** auto-rewrite two-column fields or `approved_use` on linked records solely because an agreement row changed.

Revocation that must stop use immediately still goes through master deny + removal design (#5786 / #5795); the agreement change is an input, not a silent bulk mutate.

## Interaction with sibling designs

| Issue / doc | Interaction |
| --- | --- |
| #5785 channel-scoped conditions | `approved_use` and channel flags stay as designed; owner agreement seeds them; party grants (`permission_grants`) remain for CMG/MLB/Yankees/Eig |
| #5786 master permit/deny | `ownerLink` / Multi LCD reads this register; writers stay PA/named admins |
| #5795 published-record removal | Owner notify on take-down uses owner contact_ref; deny from agreement revoke can trigger removal sweep |
| #5784 rights policy | Unknown / no agreement → pending/pending for new records; editorial `approved-for-public-copy` stays separate |
| `rights_evidence` 0059/0061 | Evidence log + optional link to agreement id; not the owner register |
| `permission_grants` | Party channel authority unchanged; do not merge owner register into party enum |

## Two options summary (for Product Authority)

| Option | Shape | Pros | Cons |
| --- | --- | --- | --- |
| **A — Recommended** | `content_owners` + `content_owner_agreements` + `owner_link` / Multi junction + propose→approve apply | Clear audit; Multi works; matches PA person-approval rule | New tables; implementation Issue + #5752 |
| **B — Deferred register** | Only `owner_link` text/Multi on use_decision; agreements as notes until later | Smaller first migration | Weak Multi; hard to seed agreements; rework later |

Recommendation: **A**.

## Implementation gate

Design only (#5818). Schema and modules need a child Issue → PR → merge → #5752 (and Production Go where required). No connector writes. No closing of parent #5774 from this Issue alone.

## Acceptance map

| AC (#5818) | This note |
| --- | --- |
| Tables/columns for owner + agreement | §§1–2 |
| Link to one owner or Multi | §3 |
| Update path on agreement change (propose → person approve) | §4 |
| Interaction with #5785 / #5786 / #5795 / evidence / grants | Interaction table + §§2–3 |
| No Production Go; implementation later | Implementation gate |
