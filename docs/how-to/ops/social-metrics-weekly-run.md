---
Doc Type: How-To
Audience: AI
Authority Level: Procedure
Owns: The weekly run that collects social performance for the Facebook Page, Instagram, Pinterest and X, keeps the history, and rebuilds the comparison and trend dashboard
Does Not Own: Social posting rules, platform strategy, or any decision to change or drop a platform
Canonical Reference: /docs/reference/operations/social-posting-strategy-revised-2026-11.md
Related Issues: #5721, #6337, #6340, #6348
Last Reviewed: 2026-12-06
---

# Weekly social metrics run

Product Authority, 2026-12-06: collect the data, graph it, and judge performance over time. A platform decision is strategic. Changes in approach come before any drop. **No step below is done by a person**, and the dashboard makes no drop recommendation.

## Interval

Once a week, every Monday, for the week that just ended (Monday to Sunday, New York). The previous week is read again the same run, because likes and clicks keep arriving for a few days. Buffer refreshes daily and keeps 31 days; Zapier's free plan allows 100 tasks a month and posting already uses about 60, so a daily pull is not affordable.

## What is read

| Account | Source | Metrics |
| --- | --- | --- |
| X | Buffer `get_aggregated_post_metrics`, read by `.github/workflows/ops-social-metrics-buffer.yml` (#6337) | posts, impressions, reactions, comments, clicks, reposts, engagement rate |
| Pinterest | Buffer `get_aggregated_post_metrics`, read by the same workflow (#6337) | posts, impressions, reactions, comments, clicks, saves, engagement rate |
| Instagram | Meta Graph API, read by `.github/workflows/ops-social-metrics-instagram.yml` (#6340) | posts, likes (reactions), comments |
| Facebook Page | Zapier Facebook Pages `post_by_you` | posts only; Zapier returns no counts (tested 2026-12-06) |
| Facebook group | none | **Not tracked.** Meta removed the Groups API in 2024 and there is no automatic export. |

A metric a source cannot supply is stored as `null`, never `0`.

## Steps

1. The weekly GitHub workflow `ops-social-metrics-buffer.yml` reads Facebook, Pinterest and X from Buffer (last two completed weeks) and appends rows to the data branch `social-metrics-history`. Until it has run clean for two weeks, also keep the manual read below, then retire it (#6337). Manual read: each Buffer channel for the week: use `list_channels` for the channel ids at run time (service `twitter` is X, `pinterest` is Pinterest), then `get_aggregated_post_metrics` with the Monday 00:00 to Sunday 23:59:59 window in New York time.
2. Instagram is read by the weekly GitHub workflow, not by an agent: it appends rows (source `meta`) to the data branch `social-metrics-history`; copy any new rows into the run's `rows.json`. Read the Facebook Page through Zapier for the same week. Each read uses a Zapier task; keep to one read per account.
3. Write the readings as a JSON array of rows. Each row has `week_start` (a Monday), `data_through`, `platform` (`facebook`, `instagram`, `pinterest`, `x`), `source` (`buffer`, `zapier`, `meta`), and the metrics `posts`, `impressions`, `reactions`, `comments`, `clicks`, `saves`, `reposts`, `engagement_rate`.
4. Append them: `node scripts/ops/social-metrics-collect.mjs add rows.json`. Rows are append-only: the same reading twice is skipped, and a later reading of the same week (a later `data_through`) is added as a new row. Nothing is rewritten.
5. Rebuild the page: `node scripts/ops/social-metrics-dashboard.mjs`. It writes `data/social-metrics/dashboard.html`.
6. Commit the new rows and the page on a branch under the standing source Issue #5721 and open the pull request. These are data files, so it is a non-production change.

## Rules

- Raw counts only. No names, no account handles beyond the platform, no secrets.
- An account that cannot be read is listed as **not tracked** on the dashboard, with the reason. It is not filled by hand.
- Pins the account owner saves from other Pinterest accounts show as "via network" in Pinterest. They are not sent through Buffer, so they are not in these numbers (Product Authority, 2026-12-06).
- A trend needs three weeks of data. Until then the dashboard says "not enough history".
- Interactions per post is reactions + comments + clicks + saves + reposts divided by posts. Sources report different interactions, so compare accounts with care.

## Verify

Run `npx vitest run tests/social-metrics.test.mjs`, open the page, and check that every account appears either as tracked or as not tracked with a reason.

## Instagram: Meta Graph API setup (#6340)

Ongoing vendor traffic runs from GitHub (#6336). Zapier stays on the Free plan for Instagram posting only. Product Authority does these steps once; no value is pasted into chat or an Issue.

1. In Meta for Developers, use an app with the Instagram Business account linked to the Facebook Page, and generate a long-lived access token with the read permissions for the account's media (likes and comments counts).
2. Add two repository secrets: `INSTAGRAM_GRAPH_ACCESS_TOKEN` and `INSTAGRAM_BUSINESS_ACCOUNT_ID`.
3. Run the workflow once by hand (`workflow_dispatch`). Until both secrets exist it prints `configured: false` and succeeds without calling Meta.
4. Long-lived tokens expire (about 60 days). Refresh the token before it expires and replace the secret; a failed run reports the Graph API error with the token redacted.

The script only reads the media list. It does not post, edit or delete anything on Meta, and it does not collect reach or impressions.

## Buffer workflow (#6337)

`ops-social-metrics-buffer.yml` runs Mondays at 13:15 UTC (and by hand with `workflow_dispatch`). It uses the existing `BUFFER_API_KEY`, is read-only, and prints counts only. Facebook shares are stored as `reposts`; reach and views are not stored. A channel that is missing or disconnected in Buffer fails the run. Rows land on `social-metrics-history`, the same branch as the Instagram workflow; until the rows are merged into `data/social-metrics/` on `main` by the weekly data PR, the dashboard on `main` does not show them.

## Weekly data sync and dashboard (#6348)

`ops-social-metrics-dashboard.yml` runs Mondays at 14:00 UTC, after the Buffer (13:15) and Instagram (13:30) collectors. It rebuilds the dashboard from the rows on `social-metrics-history` together with the rows on `main`, commits the page to the data branch and uploads it as the workflow artifact `social-metrics-dashboard` (kept 90 days).

It opens the data-only pull request to `main` (new rows plus `dashboard.html`, source Issue #5721) only when the repository secret `SOCIAL_METRICS_PR_TOKEN` exists. A pull request opened with the default workflow token does not start the required checks, so that secret must be a token that can open pull requests; only Product Authority can add it. Without it the run says so and skips the PR step. From 2027-01-01 each such PR is approved and merged by Product Authority only (change freeze).
