---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: How a photo uploaded in error is removed from D1 and Backblaze through the governed removal workflow
Does Not Own: The decision to remove a photo, rights decisions, or the archive sweep for archive records
Canonical Reference: /docs/how-to/ops/takedown-soft-delete-and-recovery.md
Related Issues: #5651, #5098, #6115
Last Reviewed: 2026-12-15
---

# Remove photos uploaded in error

## Purpose

Remove a photo from the site's `photos` table and its file from Backblaze (B2) when Product Authority has decided it should not have been uploaded. Agents never hand-edit Production rows, so the removal runs through one workflow with a dry run first.

This is for photos with no archive record. A record in the archive lifecycle is removed by the archive sweep (#5098) instead.

## Scope

Workflow: `.github/workflows/ops-remove-photos.yml`. Script: `scripts/ops/remove-photos.mjs`, library `scripts/ops/remove-photos-lib.mjs`.

Deleting a B2 object cannot be undone from this repository. Each removed row's full before-state is printed in the job summary so a person can re-insert it. A removal needs Product Authority's decision recorded on an open source Issue that names the exact photos.

## Steps

1. **Find the photos.** Read the row for each photo: its id and the `phash:<16 hex>` tag in `photos.tags`. The hash is unique per picture; the file name shown in the gallery is not.
   Rows added by content discovery (file names that start `LGFC_`) have no `phash:` tag. For those, name the photo as `<id>:file=<exact stored file name>` instead (for example `9547:file=LGFC_1234_Name.jpg`). The name is the last part of the B2 key and must match exactly, so a wrong id is still refused (#6115). A refused photo in the dry run shows its stored hash, title and address, so the proof can be read from a dry run with a placeholder.
2. **Open or use the source Issue** that records Product Authority's decision and lists each photo as `<id>:<phash>`.
3. **Dry run.** Actions, **OPS — Remove photos (#5651)**, Run workflow: enter the Issue number, the photos (`9691:2aec4a52da66b255,9689:26ae9ebe3e260100`), leave `apply` false. The job summary lists each photo as matched with its B2 object, or REFUSED with the reason.
   Photos that came from content discovery also have a `media_assets` record (the rights and provenance record), which makes the tool refuse them. When Product Authority has decided to remove the photo and keep that record, set the `keep_media_assets` input to true (`--keep-media-assets`). Only the `media_assets` check is skipped, the record is left in place so a later discovery run flags the file instead of re-importing it, and every other reference (matchups, milestones, join requests) still blocks (#6115).
4. **Read the result.** A photo is refused when its id does not exist, its hash differs, its address cannot be read, or anything still references it (milestones, matchups, join requests, the media records). If any photo is refused, nothing is deleted, even on apply: fix the list and run the dry run again.
5. **Apply.** Dispatch again from `main` with `apply` true and `confirm` typed as `confirm`. It deletes each B2 object (every version), then the `photos` row, and checks the row is gone. A failure part way leaves the row in place; run it again to finish.
6. **Record it.** Post the removed ids and the run link on the source Issue, and check the photos no longer appear in `GET /api/photos` or the gallery.

## Rollback

B2 objects are gone for good; the original files are with whoever uploaded them. To put a row back, a person re-inserts it from the before-state in the job summary and re-uploads the file.
