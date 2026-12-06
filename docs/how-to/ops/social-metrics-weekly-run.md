---
Doc Type: How-To
Audience: AI
Authority Level: Procedure
Owns: The weekly run that collects social performance for the Facebook Page, Instagram, Pinterest and X, keeps the history, and rebuilds the comparison and trend dashboard
Does Not Own: Social posting rules, platform strategy, or any decision to change or drop a platform
Canonical Reference: /docs/reference/operations/social-posting-strategy-revised-2026-11.md
Related Issues: #5721
Last Reviewed: 2026-12-06
---

# Weekly social metrics run

Product Authority, 2026-12-06: collect the data, graph it, and judge performance over time. A platform decision is strategic. Changes in approach come before any drop. **No step below is done by a person**, and the dashboard makes no drop recommendation.

## Interval

Once a week, every Monday, for the week that just ended (Monday to Sunday, New York). The previous week is read again the same run, because likes and clicks keep arriving for a few days. Buffer refreshes daily and keeps 31 days; Zapier's free plan allows 100 tasks a month and posting already uses about 60, so a daily pull is not affordable.

## What is read

| Account | Source | Metrics |
| --- | --- | --- |
| X | Buffer `get_aggregated_post_metrics` | posts, impressions, reactions, comments, clicks, reposts, engagement rate |
| Pinterest | Buffer `get_aggregated_post_metrics` | posts, impressions, reactions, comments, clicks, saves, engagement rate |
| Instagram | Zapier Instagram for Business `new_media` | posts, likes (reactions), comments |
| Facebook Page | Zapier Facebook Pages `post_by_you` | posts only; Zapier returns no counts (tested 2026-12-06) |
| Facebook group | none | **Not tracked.** Meta removed the Groups API in 2024 and there is no automatic export. |

A metric a source cannot supply is stored as `null`, never `0`.

## Steps

1. Read each Buffer channel for the week: use `list_channels` for the channel ids at run time (service `twitter` is X, `pinterest` is Pinterest), then `get_aggregated_post_metrics` with the Monday 00:00 to Sunday 23:59:59 window in New York time.
2. Read Instagram and the Facebook Page through Zapier for the same week. Each read uses a Zapier task; keep to one read per account.
3. Write the readings as a JSON array of rows. Each row has `week_start` (a Monday), `data_through`, `platform` (`facebook`, `instagram`, `pinterest`, `x`), `source` (`buffer`, `zapier`), and the metrics `posts`, `impressions`, `reactions`, `comments`, `clicks`, `saves`, `reposts`, `engagement_rate`.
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
