---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: Operator steps for the Production health and Day-2 monitoring checks (stage 1): what each check proves, where it alerts, how to respond, how to disable
Does Not Own: Monitoring strategy and stages (#4468), rollback authority (#3633 decision record), the per-workflow failure watcher procedure (docs/how-to/ci/workflow-failure-exception-issues.md)
Canonical Reference: /docs/ops/reports/ci-gap-assessment-3633.md
Related Issues: #4468, #3633, #4444, #4540, #4539, #4599, #4707, #4976, #5704
Last Reviewed: 2026-12-06
---

# Run the Day-2 Monitoring Checks

## Purpose

Tell an operator, for each stage 1 monitoring check, what it proves, where its alert lands, how to respond, and how to turn it off. Every alert opens or updates one Issue in the Operations queue (`team:operations`).

## Checks

| Check | Workflow | Cadence | Proves | Alert |
| --- | --- | --- | --- | --- |
| Production audit | `production-audit.yml` | 00:15 and 12:15 UTC | Playwright invariants pass against `https://www.lougehrigfanclub.com` (read-only) | Issue `Production Audit Failed (Playwright Invariants)` |
| Site uptime probe | `ops-site-uptime-probe.yml` | Every 30 minutes | `www`, `/faq/`, `/api/health` with D1, the `pages.dev` host and the apex answer HTTP 2xx | Issue `OPS — Site uptime probe — failure detected` |
| Photo address check | `ops-photo-address-check.yml` | Every 6 hours at :23 | Every photo address the public photo list and the current Weekly Matchup serve returns an image from Backblaze. A 404, an XML error body, a non-image or a timeout fails it, after one retry | Issue `OPS — Photo address check — failure detected` |
| B2 download-cap usage | `ops-b2-cap-usage-check.yml` | 06:30, 13:00, 14:00, 14:45 UTC | Daily download spend vs the $1/day cap (70% and 90% alerts) from Usage Reports when readable, plus a live download_cap probe before the 10:00 ET social posts (#5704) | Issue `OPS — B2 download cap usage alert` (or `OPS — B2 usage reports not readable for cap check`) |
| Duplicate photo sweep | `ops-duplicate-photo-sweep.yml` | Daily at 12:47 UTC | Every published photo is compared in memory, including a photo with no stored hash. A new near-duplicate pair opens one Issue; a reviewed pair and renditions of one original do not. Nothing is written to Production | Issue `OPS — Near-duplicate published photos` |
| Asset register reconcile | `ops-asset-register-reconcile.yml` | Mondays 12:30 UTC | The asset register matches the repository's inventories | Issue opened by the reconcile script |
| Workflow failure watcher | `ops-workflow-failure-exception-issues.yml` | On each watched run | A watched workflow failed on `main` | Issue `OPS EXCEPTION: <workflow> failed` |
| Scheduled job health | `ops-scheduled-job-health.yml` | Every 2 hours at :40 | Every scheduled workflow is enabled and succeeded on `main` within its window | Issue `OPS — Scheduled job health — stale or disabled job` |
| Repeated failure halt | `ops-halt-repeated-failures.yml` | Hourly at :17 | No scheduled workflow has 3 consecutive failures on `main`. One that does is disabled and gets one Issue; a Production-protecting job alerts and keeps running | Issue `OPS HALTED: <workflow> halted after 3 consecutive failures` or `OPS ALERT: <workflow> failed 3 times in a row (not halted)` |
| Production edge health | `ops-production-edge-health.yml` | 06:45 and 18:45 UTC | Home and FAQ answer HTTP 2xx, send a cache-control policy that cannot stay stale for more than a day, and respond within 8 seconds. Also checks that scheduled-job health succeeded within 6 hours | Issue `OPS — Production edge health — check failed` |
| Weekly operations scorecard | `ops-weekly-operations-scorecard.yml` | Mondays 13:00 UTC, and on demand | The last 7 days of uptime, job health, delivery, restore time, the Operations queue, backup age, and Priority 1 projects | Comment on the standing Issue `Weekly scorecard`, and a daily-refreshed web page at `https://wdhunter465.github.io/next-starter-template/pmo-dashboard/scorecard.html` (#4976) |

Backup success is visible in two places. `OPS — D1 Backup Scheduled Daily Export (#3268 Phase 3)` and `OPS — Snapshot Backup` are on the failure watcher, so a failed run opens `OPS EXCEPTION: <workflow> failed`. Scheduled job health also fails the daily export when its last success is older than 30 hours.

These workflow failures open an Operations exception even though the job also writes its own runtime finding: `OPS — B2 D1 Daily Sync`, `OPS — B2 S3 Smoke Test`, `OPS — Matchup Pair Monitor`, and `OPS — Production Edge Health`. Production audit keeps its own Issue, `Production Audit Failed (Playwright Invariants)`, and is not duplicated on the watcher.

Production deploy is the Cloudflare Pages Git integration. There is no repository deploy workflow to chain. After a deploy, dispatch `OPS — Production Audit` or wait for the 00:15 or 12:15 UTC run.

Scheduled job health covers the silent case the watcher cannot see: a job that stopped running, was disabled, or keeps failing past its window. Its windows are in `JOBS` in `scripts/ops/scheduled-job-health.mjs`. A test fails if a scheduled workflow is added without an entry there.

## Procedure

### Respond to an alert

1. Open the Issue and the linked run. Read the failing step or the failing row of the report.
2. Classify it:
   - **Production broken by the last deployment.** Under the standing rollback Go for the launch window (#3633, 2026-10-12), roll back to the last good Cloudflare Pages deployment with `docs/how-to/website/website-production-rollback.md`, then report on the Issue. The code fix still goes through a reviewed PR.
   - **Real fault, not deploy-related.** Open or name a source Issue and fix it by PR.
   - **External or temporary cause** (a third-party API outage, a runner host offline). Confirm with a re-run, then record the cause.
   - **Missing secret or configuration.** Record who provisions it.
3. Close the Issue with a comment naming the fix or decision. The uptime probe and scheduled job health post a recovery comment on a clean run; they do not close the Issue.

### Disable a check

- **One job in scheduled job health:** remove its `JOBS` entry by PR and say why in the PR. Removing the workflow file has the same effect, and the coverage test then expects the entry to be gone.
- **A whole check:** disable the workflow in the Actions tab for an emergency, then remove its `schedule:` by PR. Scheduled job health reports a disabled workflow until the PR lands. That is intended.
- **The failure watcher:** remove the workflow's name from its `workflows:` list and from `docs/how-to/ci/workflow-failure-exception-issues.md`.

## Verification

- `npx vitest run tests/scheduled-job-health.test.mjs tests/production-edge-health.test.mjs` passes. The edge-health tests fail a missing cache-control header, a long max-age with no revalidation, a slow response, a non-2xx response, a thrown fetch, and a silent scheduled-job health monitor.
- After merge, run `OPS — Scheduled Job Health` by `workflow_dispatch` and read the step summary table.

## Limits

- Production edge health watches `ops-scheduled-job-health.yml`. Scheduled job health watches `ops-production-edge-health.yml`. If both stop, neither can say so.
- There is no out-of-band alert channel (gap row 70). Alerts reach Operations through GitHub Issues only. A second channel needs a Product Authority choice.
- The shared three-failure halt is `ops-halt-repeated-failures.yml` (#4637). It is already on `main`.

## Rollback

Revert the PR. Monitors stop alerting; no Production state changes.
