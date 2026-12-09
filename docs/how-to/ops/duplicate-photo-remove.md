---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: How a near-duplicate published photo is hidden in D1 and later purged from B2 after the hold
Does Not Own: The decision which copy to keep, the near-duplicate sweep that reports pairs, or archive-lifecycle removals
Canonical Reference: /docs/how-to/ops/remove-photos.md
Related Issues: #4708, #4707, #5509, #5651
Last Reviewed: 2026-12-08
---

# Remove a near-duplicate photo (hide, then purge)

## Purpose

When Product Authority approves one copy of a near-duplicate pair to keep, hide the other copy in D1 immediately so the site and matchup pool stop serving it, then purge its Backblaze (B2) object and photos row after a 30-day hold. Agents never hand-edit Production rows; the work runs through one workflow with a dry run first.

This is not the error-upload removal tool (`docs/how-to/ops/remove-photos.md`). That tool deletes at once and refuses any referenced photo. This tool keeps the row during the hold because closed matchups may still name the id.

## Scope

Workflow: `.github/workflows/ops-duplicate-photo-remove.yml`. Script: `scripts/ops/duplicate-photo-remove.mjs`, library `scripts/ops/duplicate-photo-remove-lib.mjs`.

Product Authority (2026-12-05 on #4708): one approval per pair; hide first; purge after **30 days** removes the D1 row and the B2 object; each run records before-state; reuse the existing removal credentials (no new delete secret).

## Steps

1. **Find the pair.** Use the near-duplicate sweep Issue (for example #5509) or a dry-run report. Read each photo's id and `phash:<16 hex>` tag. Name the copy that stays (`keep`) and the copy that goes (`remove`). For the current #5509 batch, Cloud prepared dry-run inputs in `docs/how-to/ops/5509-local-hide-queue.md` (JSON twin `scripts/ops/duplicate-photo-hide-queue-5509.json`); Local still runs the workflow as `wdhunter465`.
2. **Record the approval** on an open source Issue: which id stays, which id is removed, and the Product Authority Go.
3. **Hide dry run.** Actions, **OPS — Duplicate photo remove (#4708)**, Run workflow: `mode=hide`, Issue number, `remove=<id>:<phash>`, `keep=<id>:<phash>`, leave `apply` false. The job summary must show a matched near-duplicate pair (Hamming ≤ 10) and must not delete B2.
4. **Hide apply.** Dispatch again from `main` with `apply` true and `confirm` typed as `confirm`. D1 sets `publication_eligible = 0` and `is_matchup_eligible = -1`, and appends a `DUPLICATE_HIDDEN` marker with keep id, hide time, and Issue. B2 is not touched. The workflow posts the evidence comment on the Issue.
5. **Confirm absence.** Check that the photo API / list / matchup pool no longer return the hidden id as eligible.
6. **Purge after 30 days.** Dispatch `mode=purge` with the same `remove=<id>:<phash>` (and `keep` when known). Dry run first. Apply only from `main` with `confirm`. The tool refuses if the hold has not elapsed, if the marker is missing, if keep and remove share a B2 key, or if `content_inventory_media` still references the row. On apply it deletes every B2 version, then the photos row. `media_assets` stays so a re-upload is still flagged.

## Rollback

Before purge: clear or reverse the hide in D1 (set eligibility back) using a separate Product Authority Go. After purge: B2 objects are gone for good; restore only from the before-state in the job summary plus a re-upload.
