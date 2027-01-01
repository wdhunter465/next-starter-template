---
Doc Type: How-To
Audience: Product Authority, PMO, Operations, and implementation agents
Authority Level: Procedure
Owns: The quarterly audit of the main branch: schedule, roles, evidence standard, keep-out list, steps, verification after deploy, and rollback
Does Not Own: Why the audit exists (see /docs/explanation/main-branch-health-audit-why.md); the launch calendar; the safe change window (set by Product Authority on #4764)
Canonical Reference: /docs/explanation/main-branch-health-audit-why.md
Related Issues: #6433, #4764, #2093
Last Reviewed: 2027-01-01
---

# Run the quarterly `main` audit

Decisions recorded by Product Authority on 2027-01-01: intent conflicts between code and documents go to Product Authority; a workflow or script that has not run for 90 days is a candidate for removal; documents are in scope; the audit works on a copy and lands as one reviewed pull request; the first audit is at the end of the second quarter of 2027.

## Schedule

The audit window is the last three calendar days of each quarter:

| Quarter end | Window |
| --- | --- |
| Q2 2027 (first audit) | 2027-06-28 to 2027-06-30 |
| Q3 2027 | 2027-09-28 to 2027-09-30 |
| Q4 2027 | 2027-12-29 to 2027-12-31 |
| Q1 2028 | 2028-03-29 to 2028-03-31 |

The same window includes the quarterly cleanup of agent branches (see Agent branches below).

**Before any window:** open one Issue for that quarter's audit; Product Authority confirms the window is clear of the fundraiser, the auction and any other protected date, and records the safe change window on #4764. If either is missing the audit does not start. The launch calendar does not list auction dates; Product Authority supplies them.

## Roles

| Who | Does |
| --- | --- |
| PMO | Opens the Issue, cuts the audit copy, keeps the audit report |
| Engineering | Runs the checks, prepares the removal batches, opens the pull request |
| Operations | Runs the post-deploy checks and the rollback if needed |
| Product Authority | Decides every intent conflict and every "keep, ask" item; approves the pull request and the window |
| CMO holder (not the author) | May approve and merge under the normal merge tiers |

## Steps

1. **Baseline.** Cut the audit branch from `main` (`claude/<issue>-main-audit-<quarter>`). Run the full test suite, type check, lint and build. Record the results in the audit report. A failing baseline is fixed or listed as known before anything is removed, otherwise removal cannot be measured.
2. **Match code to documents.** Check every document (including `docs/`, except `docs/archive`) for references to files, workflows, tables, endpoints and flags that do not exist; check every script, workflow, function and test for a document that describes it. Each mismatch becomes one of: fix the document, fix the code, or **ask Product Authority** when the two disagree about intent. Documents that list retired assets on purpose get a "retired" marker instead of a fix.
3. **Find the candidates for old code.** Use the mechanical checks (unreferenced files, unused exports, tests importing missing modules, workflows and scripts with no run in 90 days, root-level one-off files) and a reading of each candidate.
4. **Prove it is old.** A candidate is removed only with all three: (a) nothing imports, calls, schedules or names it, in code, workflows, configuration, cron or documents; (b) no run or traffic in the last 90 days (GitHub run history for workflows and scripts; Cloudflare analytics for routes); (c) a named replacement, or a recorded decision that the feature was retired. Missing any one makes the item **keep, ask**. Seasonal items (fundraiser, Lou Gehrig Day, auction, yearly checks) are never judged by the 90-day rule alone.
5. **Purge in batches.** Group removals by area (for example, one batch of retired scripts, one of dead library code). After each batch re-run the full tests, type check, lint and build, and record the result. A batch that breaks anything is reverted, not patched.
6. **Report.** The audit report lists, for every removed item, the evidence for all three tests and the batch it was in; for every kept item, why; and every decision left for Product Authority. It is attached to the Issue.
7. **Land.** One pull request whose tree is the audited branch, reviewed and merged under the normal merge tiers. Because `main` deploys to Production, the pull request is treated as one package: tested on the non-production Preview and promoted inside the safe change window. It does not replace `main`, and no one force-pushes `main`.
8. **Verify after deploy.** Operations checks, at minimum: the home page and the fan club edition load; the photo pages and the social image route return images; the story library and search return published stories; the admin Photos page opens; the latest scheduled posting, edition and D1 migration workflows still run. Any failure rolls the pull request back by reverting it (one step).
9. **Close.** Post the result on the Issue, add the next window to this table if it has moved, and close the Issue.

## Keep out of every purge

- database migrations (`migrations/`), applied in Production, with a test for contiguous numbering;
- `docs/archive` and audit or evidence records (including the social audit records and the change markers in story notes);
- seed and data files that Production or the posting jobs read (for example `data/social-post-queue.json` and the story batch files);
- anything owned by a protected date in the launch calendar until that window has closed.

## Agent branches

Agent branches (`claude/...`) are cleaned up in the same window. Merged branches can be removed in bulk; a branch whose pull request closed unmerged is removed after its Issue says the work was replaced. Claude Code sessions cannot delete remote branches (the proxy refuses it), so Product Authority or Operations deletes them on GitHub, or turns on the repository setting "Automatically delete head branches" so merged branches go at merge.

## Open items for Product Authority

1. Auction dates, so the Q2 window can be confirmed clear.
2. The safe change window (when, how often, who approves) on #4764; without it no package is promoted.
3. Whether a reminder workflow should open the quarterly Issue automatically on the first day of the window (recommended; not built).
