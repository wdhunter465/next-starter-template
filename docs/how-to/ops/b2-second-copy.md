---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: How to inventory the Production B2 bucket, record versioning and lifecycle, and copy objects to the private R2 second location
Does Not Own: Photo deletes, D1 writes, B2 key changes, or the GitHub / D1 / Cloudflare backup Issues
Canonical Reference: /docs/governance/OPERATIONS-AND-RECOVERY.md
Related Issues: #6130, #6133, #4469
Last Reviewed: 2026-12-16
---

# B2 inventory and second copy

## Purpose

Photos, story images and book covers live in the B2 bucket. Pages rollback does not restore those objects. This procedure inventories every object, records whether versioning or lifecycle rules protect against deletion, and copies the objects to the private R2 backup bucket.

## Facts

| Item | Value |
| --- | --- |
| Workflow | `.github/workflows/ops-b2-second-copy-6130.yml` |
| Script | `scripts/ops/b2-second-copy-6130.mjs` |
| Source | Production B2 bucket named in `B2_BUCKET` (read-only) |
| Second location | Private R2 bucket named in `R2_BUCKET_NAME`, prefix `b2-second-copy/<timestamp>/` |
| Relationship check | `scripts/ops/b2-d1-relationship-check.mjs` against `https://www.lougehrigfanclub.com` |

Secret **names** only: `B2_ENDPOINT`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `CLOUDFLARE_ACCOUNT_ID`. Never print values.

The existing B2 photo key is limited to the photo bucket, so the second copy uses R2 rather than a new B2 bucket. Creating a bucket or widening a key is Product Authority's step.

## Steps

### 1. Dry run (default)

1. After this change is on `main`, open Actions and run **OPS — B2 Inventory and Second Copy (#6130)**.
2. Leave `copy_apply` empty. The job inventories objects, records versioning and lifecycle, and runs the relationship check. The relationship check resolves site-relative photo addresses such as `/api/photo-media/<id>` against the Production base before it fetches.
3. Read the comment on #6130. Confirm the inventory checksum and that no secret values appear.

### 2. Live second copy

1. Run the same workflow and type `confirm` for `copy_apply`.
2. The script copies each object to R2 and uploads the inventory beside the D1 backup store.
3. Record object count, inventory checksum, versioning, lifecycle, copy verification, and the relationship-check result on #6130 and parent #6133.

### 3. Second copy after the last upload

The library keeps growing until 2026-12-31. After the last upload before the freeze, run the live copy again and record the new timestamp and checksums on #6130.

## Held work

The live copy and the later recopy are operator runs after merge. This procedure does not close #6130.
