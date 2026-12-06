---
Doc Type: Operations Report
Audience: Human + AI
Authority Level: Evidence / Status Index
Owns: The 2027 launch monitoring review: website capabilities against repository monitoring visibility, ranked gaps, and the alert-to-response path
Does Not Own: Workflow changes, alert thresholds, Production authorization, or the closing changes for any gap
Canonical Reference: /docs/governance/OPERATIONS-AND-RECOVERY.md
Related Issues: #4657, #4439, #4468, #4444, #4414, #5704
Last Reviewed: 2026-12-06
---

# Launch monitoring gap review

First slice of #4657 (Claude Code, 2026-12-05, at Product Authority's direction). Method: each row is read from the workflow files in `.github/workflows/` (name, schedule and header comment) and from read-only checks of the public site, Facebook and Instagram on 2026-12-05. Run histories were not audited here, so "covered" means a check exists, not that it has been green. The two items marked **unconfirmed** need a look at the workflow before they are relied on.

## 1. Capabilities and what the repository can see

| Capability | Monitoring today (workflow, interval) | What happens on failure |
| --- | --- | --- |
| Site up (public pages) | `Site Uptime Probe`, every 30 minutes; `Production Edge Health`, 06:45 and 18:45 UTC; `Production Audit`, twice daily | Operations Issue opened or updated |
| Certificate and apex redirect | `Certificate and apex redirect (#4688)`, daily | Operations Issue |
| Member sign-in | `Synthetic sign-in check`, every 2 hours | Operations Issue |
| Join, verify and welcome email | Mentioned in the sign-in check and uptime probe headers only. **Unconfirmed** that email delivery itself is tested | None known |
| Admin area | No dedicated check found | None |
| Deploys (Cloudflare Pages) | `Pages Deploy Failure Alert`, `Cloudflare Pages Auto-Retry`, `Main Change Monitor` | Alert issue; automatic retry |
| 10:00 AM scheduled publish | `Scheduled Content Publish`, 14:00 and 15:00 UTC; `Scheduled Post Presence`, 20 minutes later | Operations Issue when a publish comment is missing |
| Daily social posts (Facebook, Instagram, X, Pinterest) | `Social Post Hand-off to Zapier` and `Social Post to X` (every 30 minutes in the window), `Social Post Heartbeat` (12:00 New York, checks the ledger, public feed and image) | Heartbeat opens one Operations Issue. On 2026-12-03 no daily post Issues were created and the heartbeat's result for that day is **unconfirmed** (#5704) |
| Photo storage (B2) | `B2 S3 Smoke Test`, daily; `Photo Address Check`, every 6 hours; `B2 inventory audit`; `B2 D1 Daily Sync`; `Duplicate Photo Sweep`, daily | Operations Issue (for example #5693, #5694) |
| D1 database | `D1 Backup Scheduled Daily Export`, `Snapshot Backup`, quarterly restore drill; `Auth purge`, daily | Failure issue |
| Scheduled jobs themselves | `Scheduled Job Health` (monitor of monitors), every 2 hours; `Halt Repeated Action Failures`, hourly; `Workflow Failure Exception Issues` | Operations Issue; repeated failures halt the job |
| Secrets and tokens | `Secret expiry reminder (#4691)`, daily | Reminder Issue |
| Agent runner (Cursor) | `LGFC Cursor Runner Health`, twice daily; `Cursor Bridge Watch`; `Repository Runner Health` | Operations Issue; wake path |
| Operations Issue handling | `Operations Issue wake`, every 15 minutes (escalates to the secondary holder after 30 minutes); `Stale communication detector`, every 15 minutes | Wake and escalation comments |
| Content rights (published) | `Published Content Permission Monitor`, `Matchup Pair Monitor` | Monitor issues |
| Fundraiser and Givebutter | No check found (no API key yet; the campaign is unpublished) | None |
| Web analytics and traffic | No check found | None |
| Free-tier limits (Zapier tasks, B2 daily download cap) | Zapier tasks: manual monthly check (#5586). B2 cap: none found | None for the B2 cap |

## 2. Gaps, ranked by launch risk

| Rank | Gap | Why it matters before 2027-01-01 | Proposed closing change | Owner role |
| --- | --- | --- | --- | --- |
| 1 | **Daily post gap detection.** Missing daily post Issues on 12-03 went to a missed public post. No check says "a post Issue exists for today" before the heartbeat window | Public posts are the launch's main visible activity | Root cause under #5704; add a check that today's `social-post` Issues exist by 15:30 UTC and that Facebook and Instagram posts follow | Operations |
| 2 | **Zapier health is invisible.** The Zaps' `last_run` field is stale, the connector's default Facebook and Instagram connections were gone (saved again 2026-12-06), and the checklist still expects three Zaps although Zapier now carries two (Facebook Page, Instagram) and Buffer carries two (X, Pinterest) | A failed Meta token stops posting with nothing in the repository to see | Add a Facebook and Instagram "post exists within 30 minutes" read to the heartbeat, replacing reliance on Zapier status; reconcile the Zap list with the checklist in #5586 | Operations, then PMO |
| 3 | **Fundraiser page and Givebutter.** Publish date 2027-02-01; no monitoring of campaign status, widget or donate page | A broken donate path during the fundraiser window costs money and trust | Add a public-page probe for the campaign and widget URLs once published; add API checks when the key arrives | Engineering |
| 4 | **Email delivery.** Join, verify and welcome emails not confirmed as tested end to end | Members who never receive a verify email silently fail to join | Confirm what the synthetic sign-in covers; if email is not covered, add a test-mailbox check | Engineering |
| 5 | **B2 download cap.** B2 daily cap and the 3x allowance are not monitored; #5686 and #5687 reduce the risk but add no alert | A capped bucket takes down photos site-wide | Add a daily cap-usage read to the B2 smoke test and alert at 70 percent. **Status 2026-12-06:** PR #5730 (#5704) adds this check and waits for Product Authority | Operations |
| 6 | **Admin area probe.** No check that the admin dashboard loads | Admin tasks fail unnoticed | Add an authenticated admin probe using the existing synthetic account | Engineering |
| 7 | **Analytics and traffic.** No monitoring of traffic anomalies | Lower urgency; useful in the fundraiser window | Decide whether the club wants it; defer if not | Product Authority |

## 3. Alert-to-response path

1. A scheduled check fails. `Workflow Failure Exception Issues`, `Scheduled Job Health` or the check itself opens or updates **one Operations Issue** (team:operations, `ops:priority:1` to `4`). Automatic.
2. `Operations Issue wake` (every 15 minutes) posts a wake comment naming the primary holder (Cursor). Automatic.
3. Cursor, as first responder, acknowledges within 30 minutes. If it does not, the same workflow posts an escalation naming the secondary holder (Claude Code). Automatic.
4. The responder classifies the cause and applies a **fix already allowed by role**: re-run a failed job once, retry a deploy (`Cloudflare Pages Auto-Retry`), `Post-Merge Self-Healing`, or `Halt Repeated Action Failures` stopping a looping job. Automatic or agent action, no approval.
5. Anything that is a Production write, a secret, a cost, a rollback of Production or a policy decision **needs Product Authority** (or a CMO holder for a Production-tier merge). The responder labels the Issue `wait:product` with the exact question and moves it to `stream:blocked` for the daily review.
6. A later clean run comments recovery on the Issue; the responder closes it with evidence.

## 4. Next steps

Gap-closing changes are separate Issues, one pull request each, in the order above. Gaps 1 and 2 are covered by #5704. Workflow changes need Product Authority approval and independent review (#4657).

Status 2026-12-06: the Zapier connection gap is closed for Facebook and Instagram; the weekly social performance history (#5721) records weekly post counts and engagement where the source gives them, but is not a failure alert, so gap 2's heartbeat read is still open.
