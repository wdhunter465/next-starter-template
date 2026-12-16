---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: How to run the D1 backup 30-day retention step, the 26-hour missing-backup alert, and the on-demand isolated restore-verify drill
Does Not Own: Production D1 writes; secret values; the daily export implementation itself (#3268)
Canonical Reference: /docs/governance/OPERATIONS-AND-RECOVERY.md
Related Issues: #6129, #3268, #6133
Last Reviewed: 2026-12-16
---

# D1 backup retention, missing-backup alert, and on-demand restore verify

## Purpose

The daily D1 export (`ops-d1-backup-scheduled-daily-3268.yml`) already writes a checksummed SQL dump to the private R2 backup bucket. #6129 adds three operator paths around that export: a 30-day retention report (and optional prune), an Operations Issue when no export has succeeded in 26 hours, and an on-demand isolated restore-verify run.

## Facts

| Item | Value |
| --- | --- |
| Daily export workflow | `.github/workflows/ops-d1-backup-scheduled-daily-3268.yml` (09:00 UTC) |
| Retention workflow | `.github/workflows/ops-d1-backup-retention-6129.yml` |
| Missing-backup workflow | `.github/workflows/ops-d1-backup-missing-alert-6129.yml` |
| On-demand restore verify | `.github/workflows/ops-d1-backup-restore-verify-ondemand-6129.yml` |
| Existing isolated restore | `.github/workflows/ops-d1-backup-phase2-restore-verify-3268.yml` |
| Backup prefix | `d1-backups/<database>/<timestamp>/` |
| Retention | 30 days |
| Missing-backup threshold | 26 hours |
| Production databases named in Pages bindings | `lgfc_lite` (Production), `lgfc-litedev` (Preview) |

Secret **names** only: `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `D1_DATABASE_NAME`. Never print values.

## Steps

### 1. Retention dry run (default)

1. After this change is on `main`, open Actions and run **OPS — D1 Backup 30-day Retention (#6129)**.
2. Leave `retention_apply` empty. The job lists expired keys and comments the report on #6129.
3. The scheduled 10:30 UTC run is also a dry run.

### 2. Retention apply (destructive to expired backup objects)

1. Read the latest dry-run report on #6129.
2. Dispatch the same workflow with `retention_apply` = `confirm`.
3. Record the deleted-object count on #6129. This still does not write Production D1.

### 3. Missing-backup alert

1. The hourly workflow opens `OPS: D1 daily backup missing (no successful export in 26 hours)` when the daily export has no success inside 26 hours.
2. If that Issue is already open, the workflow comments instead of opening a second one.
3. Dispatch with `dry_run` = `yes` to report without opening an Issue.

A test fire after merge is: dispatch the missing-alert workflow, confirm the step summary, and confirm #6129 received the result comment. Do not invent a fake outage by disabling the daily export.

### 4. On-demand restore verify

1. Dispatch **OPS — D1 Backup Restore Verify On Demand (#6129)** with `confirm_restore_verify` = `confirm`.
2. The job restores the latest R2 backup into a throwaway D1 database, checks table counts, then deletes that database.
3. Claude Code runs the recorded manual drill after merge and posts row-count evidence on #6129. The final full export of every Production table is also Claude Code's step on or after 2026-12-29.

## Out of scope

- Production D1 writes or restores into `lgfc_lite`
- Printing secret values
- The GitHub backup (#6128) and B2 second copy (#6130)
