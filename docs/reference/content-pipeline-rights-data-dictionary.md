---
Doc Type: Reference
Audience: Human + AI
Authority Level: Controlled
Owns: Column-by-column definitions and provenance for content_items, rights_evidence
  (including its per-photo usage_decision workflow), and media_assets
  (#3551/#3552/#3658/#3748 content-pipeline rights lineage)
Does Not Own: Publication-prep gating logic (content-pipeline-publication-prep.ts);
  legacy photos/media_assets quarantine remediation (#3658 itself)
Canonical Reference: /docs/reference/lgfc-content-schema-reference.md
Related Issues: #3551, #3552, #3658, #3748, #5774, #5863
Last Reviewed: 2026-12-10
---

# Content Pipeline Rights Data Dictionary

Status: **DRAFT — design reference.** Sections marked PROPOSED describe schema
that does not exist in D1 yet. This document is the audit trail for what each
column means, where its value comes from, and why it exists — written so that
if LGFC is ever asked in a copyright-infringement audit "how do you know this
photo was cleared, and where did it come from," the answer is a column lookup
here, not a reconstruction from memory or code archaeology.

## Maintenance requirement

**This document must be reviewed and updated as part of any pull request that
adds, removes, or redefines the use of a column in `content_items`,
`rights_evidence`, or `media_assets`.** A migration PR touching any of these
tables is not complete until this file reflects the change. This is a
process requirement, not a suggestion — treat it the same as updating a test
for changed behavior.

**If a table is added to, removed from, or renamed within this photo-library
pipeline**, also
review `scripts/B2_D1_SYNC_README.md` — the daily B2 → D1
deletion-reconciliation job (`scripts/b2_d1_deletion_reconcile.sh`) covers
both the legacy `photos` table and, as of #3718 phase 2b, `content_items`/
`media_assets` (soft-delete via `content_items.deleted_at`, not the `photos`
`is_matchup_eligible` flag). It needs to be extended (or a parallel
reconciliation added) any time the set of B2-backed photo tables changes,
so orphaned/missing-object rows keep getting caught in every table that
needs it. The *additive insert* side of the sync
(`scripts/b2_d1_incremental_sync.sh`) still only writes to `photos` — new
`content_items`/`media_assets` rows are created by the content-pipeline
ingest paths instead.

Every column below is tagged with its provenance:

- **Source-derived** — the value comes from the external platform (Wikimedia
  Commons, Library of Congress, etc.) as found at discovery time. LGFC does
  not edit these after they're written; they are the evidentiary record of
  what the source actually said.
- **LGFC-derived** — LGFC's own determination, decision, or annotation.
  Never presented as if it came from the source.
- **System** — infrastructure bookkeeping (timestamps, IDs, foreign keys) with
  no evidentiary or decision content of its own.

No fact is stored in more than one column. Where a human-readable summary is
useful (e.g. a credit line combining source attribution with an LGFC note),
it is assembled at display/report time from its constituent columns, never
stored as a separate duplicate column. See "Attribution model" below.

## Identifier model

Three distinct identifiers exist across this pipeline. None is derived from
either of the others, and only one is safe to treat as permanent.

| Identifier | Where it lives | Stable? | Purpose |
|---|---|---|---|
| `candidate_id` (e.g. `lgfc-gehrig-2026-513`) | `content_items.candidate_id` | **No** | A discovery-run ordinal, assigned sequentially by the discovery script at search time. Two different search runs can assign the same number to two different files (confirmed: `513` pointed to different photos in the 2026-08-17 approved batch vs. a 2026-08-25 re-run). Its only legitimate use is tracing a row back to the specific search run's raw output artifact for audit purposes — it is never a filename component and never a B2 key component. |
| `content_items.id` | `content_items.id` (D1 autoincrement primary key) | **Yes** | Assigned by D1 the moment the candidate row is written, before any B2 upload happens. Safe to use as the uniqueness anchor for anything written after that point. |
| `media_uid` (`sha256_<hash40>`) | `media_assets.media_uid` | Yes (derived from file bytes) | A content hash computed at ingest time, used only for duplicate-file detection (`SELECT ... WHERE media_uid = ?` before uploading). Not the B2 key; not a human-facing name. |

### Order of operations (confirmed against current code)

1. **Search result** → discovery script assigns a `candidate_id` (ordinal, not stable).
2. **D1** → `content_items` row is INSERTed; D1 assigns the real, stable `id`.
3. **B2** → file is fetched, hashed (`media_uid`), and uploaded under a key built
   from step 2's `id` plus the source's own filename (see B2 key convention below).
4. **D1** → `media_assets` row is INSERTed (`media_uid`, `b2_key`, `size`, ...) and
   `content_items.media_asset_id` is updated to point at it.

### Source-URL dedupe guard on `content_items` (implemented)

A photo rediscovered by a later search gets a fresh, unrelated `candidate_id`
(see above — the ordinal is not stable across runs). Without a guard, that
would create a second `content_items` row for the same real-world photo,
and if both were ever published the same photo would appear on the site
more than once. `content-pipeline-candidate-import.ts`'s
`buildContentItemUpsert` prevents this: the `INSERT INTO content_items`
statement only inserts a new row when no *other* row (different
`candidate_id`) already has the same `source_url`:

```sql
INSERT INTO content_items (...)
SELECT ...
WHERE NOT EXISTS (
  SELECT 1 FROM content_items existing
  WHERE existing.source_url = <this candidate's source_url>
    AND existing.candidate_id != <this candidate's candidate_id>
)
ON CONFLICT(candidate_id) DO UPDATE SET ...;
```

- A genuine re-import of the *same* `candidate_id` is unaffected — the
  `candidate_id != ...` exclusion means it never blocks itself, and the
  existing `ON CONFLICT(candidate_id) DO UPDATE` still applies.
- A candidate with no `source_url` is never deduped (SQL NULL comparison
  semantics make the guard a no-op) — there is nothing to compare against.
- A skipped candidate simply never gets a `content_items` row at all — it
  is not an error. `scripts/content-pipeline/import-seed-candidates.mjs`
  runs a read-only follow-up query after each import and prints which
  candidate_ids from that batch were skipped, so a dedupe is visible
  rather than silent.
- This is scoped to `source_url` exact match only — deliberately narrower
  than a fuzzy/perceptual match. Cross-source duplicates (the same photo
  found on two different platforms, therefore two different URLs) are not
  caught by this guard; that is the separate perceptual-hash dedupe
  described next.

### Cross-source perceptual-hash dedupe (implemented — #3552 phase 4)

The source-URL guard above cannot catch the same real-world photo found on
two different platforms: two different `source_url`s, two different
downloaded byte streams (different compression/crop/resolution), therefore
two different `media_uid` content hashes too — exact-hash dedup
(`media-ingest-repository.ts`) has nothing to match on. A perceptual hash
(a 64-bit "dHash", `functions/_lib/perceptual-hash.ts`) closes that gap: it
compares the *decoded, downscaled* image rather than raw bytes, so it is
robust to those differences.

This is a similarity **signal for a human reviewer, never an automatic
reject or merge** — two genuinely different photos (e.g. two similar
action shots) can legitimately land within the same Hamming-distance
threshold as two copies of the same photo.
`content-pipeline-duplicate-detection.ts`'s `findNearDuplicateMediaAssets`
compares a newly-ingested photo's hash against every other `media_assets`
row within `NEAR_DUPLICATE_HAMMING_THRESHOLD` (10 of 64 bits) and, as the
tiebreaker a reviewer actually needs, also compares the candidate's source
filename against the matched row's — a matching filename is a much
stronger duplicate signal than a close hash alone; a differing filename
means the match is ambiguous and needs a human look, not an auto-decision.
Every match (regardless of filename verdict) is recorded via
`flagCandidateAsNearDuplicate`: `content_items.duplicate_of` is set to the
closest match's `candidate_id`, `review_priority` is bumped to `high`, and
a `moderation_events` row (`event_type = 'duplicate_flagged'`) records the
full match list with distances and filename verdicts — ingestion itself is
never blocked by a hash match.

Both live ingestion paths (the admin HTTP endpoint and the CLI batch
script) compute the hash from already-fetched bytes and run this check;
`scripts/content-pipeline/backfill-media-perceptual-hashes.mjs` is a
one-time, safely-re-runnable backfill for `media_assets` rows ingested
before this phase existed (downloads each object from B2's public URL,
hashes it, and runs the same check).

**`media_assets.perceptual_hash`** (migration 0060): `TEXT`, nullable —
System (derived). Best-effort: a hash-computation failure (corrupt/unusual
image) never blocks an otherwise-valid, rights-cleared ingestion; the row
is simply left with a `NULL` hash until backfilled or re-ingested.

### B2 key convention (implemented — #3716 phase 2a)

```
LGFC_<content_items.id>_<sanitized-source-filename>.<ext>
```

Example: `LGFC_42_GehrigCU.jpg`. Built by
`buildReadableIntakeKey()`/`sanitizeSourceFilenameForKey()` in
`content-pipeline-media-key.ts`, called from both ingest paths
(`ingest-batch.mjs` and the admin `POST /api/admin/content-pipeline/ingest`
endpoint).

- Uniqueness is guaranteed by `content_items.id` (a real D1 autoincrement), not
  by any locally-computed sequence number — so two files can never collide or
  silently overwrite each other in B2, even if their `candidate_id`s happen to
  match.
- The source filename stays human-legible in a bucket listing, so an auditor
  looking directly at B2 can see what a file's original name was without
  cross-referencing a hash.
- `media_uid` (the SHA-256 hash) continues to exist as a separate column purely
  for duplicate-upload detection — it is not the B2 key and this change does
  not remove that safety check.
- Because the key is no longer a pure function of content bytes, a second
  candidate resolving to identical bytes as an already-ingested one computes
  a *different* key than what was actually written to B2.
  `commitIngestedMedia()` (`media-ingest-repository.ts`) handles this: on a
  `media_uid` dedup hit, it links against the **existing** row's real
  `b2_key`, not the new caller's freshly-computed one — otherwise a
  `content_items` row could end up pointing at a B2 object that was never
  written.

## `content_items` (migration 0042, widened 0057/0059)

| Column | Provenance | Definition |
|---|---|---|
| `id` | System | D1 primary key. The stable identifier — see above. |
| `candidate_id` | System | Discovery-run ordinal. Not stable across runs — see Identifier model. |
| `input_stream` | System | Which pipeline path created this row (`scheduled_discovery`, `member_submission`, etc.). |
| `title` | Source-derived | The file's real name/title as given by the source platform, verbatim (e.g. `File:GehrigCU.jpg`). |
| `source_url` | Source-derived | The exact page the item was found at. Also the dedupe key at import time — see "Source-URL dedupe guard" above. |
| `source_name` | Source-derived | Human-readable source name (e.g. "Wikimedia Commons"). |
| `source_owner` | Source-derived | The actual creator/photographer/rights holder the source reports (e.g. Openverse `creator`, LOC `contributor`, Commons `Artist`), not the hosting platform/institution — that distinction matters because this is who a curator contacts for a permission request. Falls back to the custodian institution only when the source gives no creator at all (#4405). |
| `source_domain` | Source-derived | Domain the item was found on. |
| `source_type` | System | Fixed category of the source (`archive`, `library`, etc.) — set once when the source itself was allowlisted. |
| `content_type` | System | LGFC's classification of the media type (`photo`, `article`, ...). |
| `summary` | Source-derived (best-effort) | Caption/description text as found. Explicitly not a rights statement. |
| `date_or_period` | Source-derived (best-effort) | Date/period as stated or inferred from source text. |
| `provenance_notes` | LGFC-derived | Free text for anything about acquisition context that doesn't fit another column. |
| `rights_status` | LGFC-derived | LGFC's rights-pipeline state for this item, mapped from `rights_evidence.conclusion`. |
| `curator_decision` | LGFC-derived | LGFC's front-line triage decision (`pending`/`approved`/`disapproved`/`delete`), separate from the deeper rights state machine. |
| `curator_decision_by` / `_at` / `_notes` | LGFC-derived | Who made the triage call, when, and why. |
| `credit_line` | LGFC-derived (assembled) | The attribution string actually used on publication. See Attribution model. |
| `media_asset_id` | System | Link to the `media_assets` row once ingested. |
| `source_metadata` | Source-derived (raw) | Constrained JSON blob (`source_record_id`, `date_accessed`, `source_citation`) — narrow by design; anything richer belongs in `provenance_notes`, not here. |

*(Review/publication/privacy-state columns omitted here — unchanged by this
proposal; see `lgfc-content-schema-reference.md` for the full existing set.)*

## `rights_evidence` (migration 0055, widened 0059, 0061)

| Column | Provenance | Definition |
|---|---|---|
| `id` | System | Primary key. |
| `content_item_id` | System | FK to the `content_items` row this evidence is about. |
| `evidence_type` | LGFC-derived | Fixed vocabulary describing what kind of evidence this is (`commons_license`, `loc_statement`, ...). |
| `evidence_url` | Source-derived | Link to the specific page/API response the evidence came from — the photo's source URL. |
| `evidence_text` | Source-derived (raw) | The source's own rights/license text, preserved as found. **Not** a paraphrase or synthesized sentence — raw field values only (see Maintenance note below). |
| `evidence_metadata` | Source-derived (raw) | Full raw scraped object (license fields, restrictions, usage terms) not already broken into their own columns. |
| `source_filename` | Source-derived | The filename as found from the source (e.g. Commons' `File:...` title). |
| `tagging_requirements` | Source-derived (derived) | Attribution/credit text the source requires, when stated (e.g. a Commons CC BY license's attribution condition) — `NULL` when the source states no such requirement. |
| `rights_holder` | Source-derived | The asserted creator/rights holder (e.g. "New York Daily News"), taken directly from the source's own artist/creator field. |
| `repository_or_collection` | Source-derived | Which platform/collection this came from (e.g. "Wikimedia Commons"). |
| `usage_decision` | LGFC-derived | Per-photo triage: `permit` (copyright found allows public/free usage), `deny` (a photo was found but requires payment/written permission), or `hold` (unknown/unclear — the default for a newly-recorded row). See "Usage-decision workflow" below. |
| `conclusion` | LGFC-derived | LGFC's classification of the evidence into `public_domain_confirmed` / `permission_granted` / `lgfc_member_owned_item_photo` / `rights_undetermined`. `NULL` until set (or `usage_decision` is `hold`/`deny`, which never carries a conclusion). **#4405:** discovery import itself now sets this automatically, but only for the narrow band of unambiguous, machine-readable source license signals — a clean Openverse/Commons CC0 or Public Domain Mark (`public_domain_confirmed`), or an attribution-only CC-BY/CC-BY-SA (`permission_granted`, since the license itself is the creator's standing permission). This still records what the source itself already asserts, never a new legal judgment; anything restrictive, free-text (LOC/DPLA), or absent gets no automated conclusion and lands on the owner-contact worklist (`listOwnerContactWorklist`) instead. A human conclusion (via the admin rights-evidence API or `content-pipeline-batch-rights-approval.ts`) always remains reviewer `!= 'automated:discovery-classifier'`. |
| `conclusion_rationale` | LGFC-derived | Plain-English explanation of what the conclusion means for LGFC's use of the item. |
| `reviewer` | LGFC-derived | Who is responsible for the conclusion — `'automated:discovery-import'` (evidence only, no conclusion) or `'automated:discovery-classifier'` (auto-recorded conclusion) for machine-written rows (#4405), a person's name otherwise. |
| `contact_info` | Source-derived / LGFC-derived | How to reach the copyright owner about this item — an email, a profile/contact-page URL (e.g. a Commons uploader's talk page), or `NULL` when no usable contact avenue exists. Captured at discovery time when a source offers one; otherwise recorded by whoever does the outreach (#4405). |
| `channel` | LGFC-derived | Which use case this conclusion covers (website, social, newsletter, ...) — a conclusion for one channel never authorizes another. |

**Fixed (#3552 phase 3):** the batch-approval writer
(`content-pipeline-batch-rights-approval.ts`) now populates `rights_holder`
(from the license note's `artist` field) and `repository_or_collection`
(`"Wikimedia Commons"`, since this writer is Commons-specific) on every new
row, via the shared `deriveCommonsProvenance()` helper in
`content-pipeline-license-conclusion-mapping.ts`. `evidence_text` now stores
the source's raw license string directly (Commons' `UsageTerms` extmetadata
field when present, otherwise the license template name itself) rather than
a synthesized sentence. The 10 rows written before this fix by the
pre-#3552-phase-3 writer need the same correction applied; run
`scripts/content-pipeline/backfill-rights-evidence-provenance.mjs`
against them (idempotent — guarded by `WHERE rights_holder IS NULL`, so
it never overwrites a row a human has since edited, and is safe to
re-run). See #3728 for that Production execution's tracking status.

### Usage-decision workflow (implemented — #3552 phase 5 / #3748)

Every `rights_evidence` row now carries its own `usage_decision`
(`permit`/`deny`/`hold`), independent of `conclusion`. This is item-level,
not a shared rule table keyed by license wording — each photo is resolved
on its own. `hold` is the default: a row written with no recognized
conclusion (e.g. `content-pipeline-license-conclusion-mapping.ts`'s
`resolveCommonsUsageDecision` couldn't map the source's license text) is
still persisted, with `source_filename`/`evidence_text`/`evidence_url`
captured for whoever resolves it, rather than the ingest/batch-approval
process aborting outright the way `mapLicenseToConclusion` throwing did
before this existed.

**Resolving a hold:** `rights_evidence` stays append-only (per the
Maintenance note at the top of this document) — resolving a `hold` means
recording a *new* row for the same `content_item_id` with
`usage_decision = permit|deny` (and a `conclusion` when `permit`), not
mutating the held row in place.
`getCurrentUsageDecisionForCandidate()` in `rights-evidence-repository.ts`
resolves the most recent row's `usage_decision` for a candidate, mirroring
`getCurrentConclusionForCandidate()`'s pattern for `conclusion`.

**Known limitation:** since this is per-photo, resolving one hold does not
apply to any other photo, even one sharing identical source wording — a
shared-rule table that propagates a resolution to every matching row was
considered for this phase and explicitly not built (see #3748's scope).

`usage_decision = hold` is evidence-triage state on a photo row. It is not the
#5774 operator rule that “pending permission blocks all planning and
publication forever.” Planning and public-use outcomes follow the two-column /
nine-outcome table and channel limits on
`docs/reference/website/lou-gehrig-rights-privacy-publication-review.md`.
Surfaces that still decide outside that master path convert under #5786.

## `media_assets` (migration 0010)

| Column | Provenance | Definition |
|---|---|---|
| `id` | System | Primary key. |
| `media_uid` | System (derived) | SHA-256 content hash, used only for duplicate-upload detection. |
| `b2_key` | System | The actual B2 object key — see B2 key convention above. |
| `b2_file_id` | System | B2's own file identifier. |
| `size` | System | Byte size, from B2. |
| `etag` | System | B2's etag. |
| `ingested_at` | System | When this row was written. |

This table deliberately carries no source/rights/filename information of its
own — that all lives on `content_items`/`rights_evidence`, keyed via
`content_items.media_asset_id`. Keeping it minimal avoids the exact
one-fact-two-places problem this document is meant to prevent.

## `rights_translation_rules` — not built (superseded by per-photo `usage_decision`)

An earlier design for this phase proposed a separate rule table, keyed by
normalized source license text, so resolving one rule would propagate to
every `rights_evidence` row sharing that wording. That cross-item
propagation was explicitly considered and **not built** for #3552 phase 5 —
see "Usage-decision workflow" above for what was built instead: a
`usage_decision` column directly on `rights_evidence`, resolved one photo at
a time. No `rights_translation_rules` table exists in D1, and none is
currently planned; if cross-item propagation becomes worth building later,
scope it as its own follow-up rather than assuming this section still
describes a pending TODO.

## Attribution model

Two columns, never a third merged one:

- **Source attribution (immutable)** — PROPOSED as its own column on
  `rights_evidence` (or reuse `rights_holder` once populated), written once
  from the source's own artist/credit data at discovery/ingest time, never
  edited afterward. This is the legal source-of-record.
- **LGFC supplemental note (freeform)** — `content_items.provenance_notes` or
  a new dedicated column, editable, for gap-filling the source omitted (a
  year, a location, a person identified after the fact).

The displayed/reported credit line (`content_items.credit_line`) is *computed*
from these two at render/report time via one shared function used by both the
public website and any future audit export — never stored as a third
independent value, so the two can never drift apart from what's shown.

## Open items (not blocking, tracked for follow-up)

- `content_items.candidate_id`'s generator computes the next sequence number
  from a local file, not from live Production D1. The B2-key fix above closes
  the dangerous consequence (silent file collision); a real duplicate
  `candidate_id` would now only cause a loud, caught `INSERT` failure. Worth
  hardening later, not urgent.
