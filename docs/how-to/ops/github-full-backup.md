---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: How to take the full GitHub backup (mirror clone, API export, names-only inventory) and where the package is stored
Does Not Own: Production writes; secret values; the D1, B2, or Cloudflare backup Issues
Canonical Reference: /docs/governance/OPERATIONS-AND-RECOVERY.md
Related Issues: #6128, #6133, #3268
Last Reviewed: 2026-12-16
---

# GitHub full backup

## Purpose

A git clone is not a full GitHub backup. This procedure takes a mirror of every branch and tag, exports Issues, pull requests, comments, labels, milestones and releases, and records Actions secret and variable **names** plus branch-protection settings that the workflow token can read. The package goes to the private R2 backup bucket the repository already uses for D1 backups.

## Facts

| Item | Value |
| --- | --- |
| Workflow | `.github/workflows/ops-github-full-backup-6128.yml` |
| Script | `scripts/ops/github-full-backup-6128.mjs` |
| Off-GitHub store | Private R2 bucket named in `R2_BUCKET_NAME` |
| Object prefix | `github-backups/<timestamp>/` |
| Who can read | Product Authority and holders of the R2 backup credentials. Public access stays off. |
| Final live run | On or after 2026-12-28 (Claude Code triggers after merge) |

Secret **names** only: `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `CLOUDFLARE_ACCOUNT_ID`. Never print values. The GitHub export stores secret and variable names, never values.

## Steps

### 1. Dry run (default)

1. After this change is on `main`, open Actions and run **OPS — GitHub Full Backup (#6128)**.
2. Leave `backup_apply` empty. The job writes the mirror, the API export, checksums, and a restore check (the mirror clones and HEAD is compared to Production `main`). The clone uses Git HTTP basic auth with the workflow token. Issue comments are exported per Issue and pull request so the repository comment list cap does not truncate the package. GitHub rate-limit responses wait and retry, then pace later requests, so a long export can finish instead of dropping comments.
3. Read the comment on #6128. Confirm SHA, sizes, checksums, and that no secret values appear. The workflow token cannot list Actions secret names; record those names from an operator token. Names only.

### 2. Live upload

1. Run the same workflow and type `confirm` for `backup_apply`.
2. The script uploads each package file under `github-backups/<timestamp>/`.
3. Record the Production SHA, package size, and checksums on #6128 and on parent #6133.

### 3. Restore check already in the job

The script clones from the local mirror and compares HEAD to Production `main`. That check does not restore Issues or Actions settings; those files are the JSON export.

## Held work

The 2026-12-28 (or later) live package is an operator run after merge. This procedure does not close #6128.
