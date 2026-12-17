---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: How the private monthly Gehrig memorabilia report email is configured and run
Does Not Own: The content-collection rights pipeline (#3551); the scheduled-content publish sweep (#4253)
Canonical Reference: /docs/governance/standards/document-authority-hierarchy_MASTER.md
Related Issues: #6156, #4253
Last Reviewed: 2026-12-17
---

# Monthly Gehrig memorabilia report

On the 1st of each month (13:00 UTC) `.github/workflows/ops-gehrig-memorabilia-report.yml` calls `POST /api/scheduled-content/gehrig-memorabilia-report` with the existing bridge token. The endpoint runs five fixed web searches, drops eBay, de-duplicates, and emails links and snippets to one private recipient. Nothing is stored or published.

## Secrets (Cloudflare Pages, Production) — each needs Product Authority's explicit Go
| Name | Purpose |
| --- | --- |
| `GEHRIG_REPORT_TO` | Recipient address (never commit it) |
| `GEHRIG_REPORT_SEARCH_API_KEY` | Brave Search API key (paid plan may apply) |
| `MAILCHANNELS_ENABLED=1`, `MAILCHANNELS_API_KEY`, `MAIL_FROM` | Already used by site email |

Until `GEHRIG_REPORT_TO` and `GEHRIG_REPORT_SEARCH_API_KEY` are set the endpoint returns `skipped: true` and sends nothing.

## Steps
1. Set the secrets above (Product Authority go required for each).
2. Run the workflow by hand as a test run.
3. Check the inbox of the configured recipient.

## Test run
Actions → "OPS — Monthly Gehrig Memorabilia Report" → Run workflow. Failures are commented on #6156.
