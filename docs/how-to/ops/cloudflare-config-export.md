---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: How to take the read-only Cloudflare configuration export and names-only secrets inventory
Does Not Own: Production writes, DNS changes, secret rotation, or the total-loss rollback order (Claude Code writes that after the first export)
Canonical Reference: /docs/governance/OPERATIONS-AND-RECOVERY.md
Related Issues: #6131, #6133, #4440
Last Reviewed: 2026-12-16
---

# Cloudflare configuration export

## Purpose

A redeploy needs Pages settings, binding names, DNS, Workers, routes, and the list of secrets to re-enter. This procedure exports those facts without secret values. It runs from GitHub Actions because the local Cloudflare connector lacks D1 and account-list permission.

## Facts

| Item | Value |
| --- | --- |
| Workflow | `.github/workflows/ops-cloudflare-config-export-6131.yml` |
| Script | `scripts/ops/cloudflare-config-export-6131.mjs` |
| Pages project default | `next-starter-template` |
| Zone default | `lougehrigfanclub.com` |
| Off-GitHub store | Private R2 bucket, prefix `cloudflare-config/<timestamp>/` |

Secret **names** only: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_PROJECT_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`. Never print values.

If a secret value exists only in Product Authority's password manager, the inventory says to recover it from that store.

## Steps

### 1. Dry run (default)

1. After this change is on `main`, open Actions and run **OPS — Cloudflare Configuration Export (#6131)**.
2. Leave `export_apply` empty. The job writes the export, the names-only inventory, and a checksum.
3. Read the comment on #6131. Confirm no secret values appear. Note any section the token could not read.

### 2. Live upload

1. Run the same workflow and type `confirm` for `export_apply`.
2. Record the export checksum, last Production deployment id and commit, and unread sections on #6131 and parent #6133.

### 3. Rollback order

After the first export, Claude Code writes the total-loss rollback order on #6131 for Product Authority review. This procedure does not close #6131.
