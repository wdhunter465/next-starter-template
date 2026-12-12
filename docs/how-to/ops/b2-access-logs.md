---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: How Backblaze B2 access logging is set up for the photo bucket, where the logs go, which keys and repo secrets read them, and what is verified
Does Not Own: Backblaze cap policy; Production deletes or key changes without a Go; the cap-check code that reads the logs
Canonical Reference: /docs/governance/OPERATIONS-AND-RECOVERY.md
Related Issues: #6025, #6026, #6031, #5734, #6023, #6059
Last Reviewed: 2026-12-12
---

# B2 access logs (photo bucket)

## Purpose

Backblaze account "usage reports" are not available to this account, so the cap check could not read real download bytes (#5734). Bucket Access Logs give per-request records. This page records the setup Product Authority made on 2026-12-11 so any agent or session can use it without being told again.

## Setup (done in the Backblaze console by Product Authority, 2026-12-11)

| Item | Value |
| --- | --- |
| Source bucket (photos) | `LouGehrigFanClub`, private, endpoint `s3.us-east-005.backblazeb2.com` |
| Log bucket | `lougehrigfanclub-access-logs`, private, same account and region (`us-east-005`), Object Lock off, encryption on |
| Logging on the source bucket | Enabled, destination = the log bucket, prefix `access-logs/` (trailing slash required) |
| Log object key format | Second option: `access-logs/<accountId>/us-east-005/LouGehrigFanClub/YYYY/MM/DD/YYYY-MM-DD-00-00-00-<UniqueString>` |
| Date source | B2 Event Time (the file name carries the day the requests happened; the time part is always `00`) |

Rules that follow from Backblaze's behaviour: logs go to a **different** bucket (logging a bucket into itself loops); log files **count toward billed storage**; the destination must be in the same account and region. Retention or a lifecycle rule on the log bucket is an open decision for Product Authority.

## Keys and repo secrets (names only; never print or paste values)

| Key | Restricted to | Capabilities | Repo secrets |
| --- | --- | --- | --- |
| `LFGC` | `LouGehrigFanClub` (photo bucket) | read and write, including `readBucketLogging` | `B2_KEY_ID`, `B2_APP_KEY`, `B2_BUCKET`, `B2_ENDPOINT` |
| `LFGC-access-logs-read` | `lougehrigfanclub-access-logs` only | read only (`listFiles`, `readFiles`, `listBuckets`, `listAllBucketNames`) | `B2_LOGS_KEY_ID`, `B2_LOGS_APP_KEY` |

Application keys are shown once by Backblaze. A key value that appears in a chat or screenshot is replaced, not kept. Creating, rotating or widening a key is Product Authority's step in the Backblaze console.

## Who can read the logs (verified)

Product Authority tested on 2026-12-11 that the log bucket is readable by LGFC agents and by GitHub CI using the `B2_LOGS_*` secrets. The test evidence is not in the repository; the first step of #6031 re-reads a real log file and records the observed format on that Issue.

## Probe workflow

`.github/workflows/ops-b2-access-logs-setup.yml` (#6026) is manually dispatched. The default is **read-only** (`apply=false`): it prints the key's capabilities, bucket restriction and the logging state of the photo bucket, and no secrets. On 2026-12-11 it confirmed logging on the photo bucket points at the log bucket. Its `apply` mode (create the bucket, enable logging) is **not needed**, because the setup above was done by hand; do not run it.

## Procedure: check that logging works

1. Confirm the setup from the repo side: dispatch `ops-b2-access-logs-setup.yml` with `apply=false` and read the run summary. It should show "Logging on the photo bucket" pointing at `lougehrigfanclub-access-logs`.
2. Confirm logs exist: in the Backblaze console, open `lougehrigfanclub-access-logs` and look under `access-logs/` for a date folder. Or list that prefix from a workflow that uses the `B2_LOGS_*` secrets.
3. If no files appear after the site has served photos, reopen **Access Logs** on the photo bucket and check it is Enabled with the right destination and prefix. Delivery can lag by hours.
4. Report what you checked and what you could not. Do not run `apply`, create keys or change bucket settings; those are Product Authority's steps.

## Open items

- #6031: extend the cap check to read downloaded bytes from these logs, using the `B2_LOGS_*` secrets for log reads only. Record the observed log format first.
- Retention or lifecycle on the log bucket (cost): Product Authority decision.
- Log delivery can lag by hours, so a same-day count can be low; say so in any report.
