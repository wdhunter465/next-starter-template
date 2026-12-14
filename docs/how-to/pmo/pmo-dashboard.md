---
Doc Type: How-To
Audience: PMO operators and AI agents
Authority Level: Procedure
Owns: PMO dashboard generation, refresh, validation procedure, operator remediation flow, and GitHub Pages limitations
Does Not Own: PMO lifecycle definitions, queue and priority policy, PMO issue contract, dashboard JSON specification, GitHub Issues source records, or Cloudflare production deployment
Canonical Reference: /docs/reference/pmo/pmo-lifecycle-and-priority-contract.md
Related Issues: #2101, #2299, #2313, #2471, #2516, #2610, #2611, #2699, #2702, #3116, #3136, #3597, #3615, #4171, #4174, #4176, #4620, #4976, #4981, #4070, #4451
Last Reviewed: 2026-11-20
---

# PMO Dashboard

## Purpose

The PMO dashboard is a generated static GitHub Pages reporting surface for PMO-managed program and project work. GitHub Issues remain the sole operational authority for PMO tracking, lifecycle, team ownership, priority, Pipeline stage, task relationships, and closeout state.

The dashboard normalizes public-safe Issue data into Active and Pipeline book views, plus a separate Team queues page of open issue counts. Generated JSON is reporting-only and must not override live Issue metadata.

Queue, priority, Project Graduation, and collaboration semantics are owned by `docs/governance/WORK-QUEUES-AND-COLLABORATION.md`. The JSON and view contract is owned by `docs/reference/pmo/pmo-lifecycle-and-priority-contract.md`. The July 2026 dashboard specification is superseded historical context.

This operator guidance was reconciled under #2699 from the PMO meeting decisions. It must not be delegated to an implementation agent to reinterpret the meeting record. Owner-display and event-refresh behavior were corrected under #3615. Team queues total open issues, PMO child/task counts, and assignment breakout were added under #4620. PMO process execution is **PMO Admin**; the current holder is in `docs/governance/AGENT-TEAM.md`.

## Scope

This how-to covers operator procedure for dashboard source fields, local generation, deterministic feature-branch validation, live operational CI validation, GitHub Pages readiness preflight, deployment, and remediation.

It does not authorize:

- priority or Project Graduation decisions;
- live label creation or migration;
- generator or validator code changes;
- routing/controller changes;
- repository settings changes other than the documented human GitHub Pages setup.

## Current authoritative model

- GitHub Issues are the live source and sole operational authority.
- The dashboard is reporting-only.
- `pmo` identifies PMO-tracked portfolio parents, children, and assignments.
- PMO Issue types are `pmo:parent` (Program/Project), `pmo:child` (counted child Issue; replaces `pmo:task`), and `pmo:assignment` (standalone PMO administration). A **task** is work inside a Child Issue, not an Issue type.
- Active parents use `team:pmo`, `pmo:parent`, and one `pmo:priority:<n>` ordered position with no 1–4 cap.
- Pipeline parents use `team:pmo`, `pmo:parent`, one `pmo:pipeline-priority:<n>`, and one canonical Pipeline stage.
- Pipeline priority reports preparation order; Pipeline stage reports maturity. They are independent of Active priority.
- Graduation Candidate is still Pipeline. It reports prepared maturity and does not authorize implementation.
- Project children use `pmo:child`, a valid parent reference, and lifecycle state. Children do not carry any team label or team-priority label, and do not carry `pmo:parent` or `pmo:assignment`.
- PMO Assignments (`pmo:assignment`) are not portfolio rows and do not count toward Parent completion.
- Standalone Operations Issues and Engineering qualification Issues are not PMO portfolio rows and do not count toward project completion.
- Generated output that does not meet this contract never receives an invented default. The defect is repaired where it occurs (#4496); the dashboard publishes no defect list, no Incomplete section and no Data quality column (#5241).
- The target runtime transition is tracked in #2702. Until it merges, legacy generated output may lag the canonical documentation; operators must use live GitHub Issues and the canonical policies when they conflict.

### Current agent ownership (`ownerAgent`)

Current execution ownership on the dashboard comes only from live `agent:*` labels:

| Live labels | Dashboard `ownerAgent` |
| --- | --- |
| Exactly one `agent:*` | Normalized display (e.g. `agent:claude` → Claude, `agent:cursor` → Cursor, `agent:grok` → Grok, `agent:grok-bot` → Grok Bot) |
| Zero `agent:*` | `Unassigned` |
| More than one `agent:*` | `Conflicting agent ownership: …` (data-quality surface; no silent pick) |

Stale Issue-body `Owner / Agent:` prose, legacy `owner:*` labels, and native GitHub assignees **must not** override or invent ownership when `agent:*` is absent or present. Body text that still says Atlas while the Issue carries `agent:claude` must render Claude.

## Public access URLs

Canonical HTML:

```text
https://wdhunter465.github.io/next-starter-template/pmo-dashboard/
https://wdhunter465.github.io/next-starter-template/pmo-dashboard/queues.html
https://wdhunter465.github.io/next-starter-template/pmo-dashboard/worklist.html
https://wdhunter465.github.io/next-starter-template/pmo-dashboard/scorecard.html
```

The four report pages (PMO dashboard, Team queues, Queue worklist, Scorecard) share one navigation bar at the top, defined once in `scripts/pmo-dashboard/report-nav.mjs`. `validate-dashboard.mjs` fails the build if any page lacks a link to the others. The Scorecard page is generated by `scripts/pmo-dashboard/build-scorecard-page.mjs` from the same data as the weekly scorecard comment on #4605. It reads GitHub with the build's `GITHUB_TOKEN` only. The numbers are recomputed at most once a day: a build reuses the last published `scorecard-data.json` while it is under 23 hours old. If a refresh fails, the page shows the last good scorecard with a notice, and the dashboard build still passes.

The scorecard has one row per social platform (X, Facebook Page, Instagram, Pinterest) with the week's planned, confirmed, failed, missing, handed-off and not-logged posts (#5198). A handed-off post is never counted as confirmed. Below the table, a trend graph shows the same counts week by week for each platform (months once there are more than 26 weeks), with a table view (#5219). The graph is drawn from `social-weekly.jsonl` on the public `scorecard-history` data branch. The weekly scorecard run appends one row per platform per week to that file: a week already recorded is skipped, a row is never edited, the branch is never deleted or force-pushed, and the rows are kept at least 10 years. If the file cannot be read, the page shows a notice instead of the graph and the build still passes.

Canonical JSON:

```text
https://wdhunter465.github.io/next-starter-template/pmo-dashboard/dashboard-data.json
https://wdhunter465.github.io/next-starter-template/pmo-dashboard/scorecard-data.json
```

The Team queues page reports:

1. **Repository total open issues** (all open Issues; PRs excluded) above the team sections.
2. **Team ownership** in this order: Operations, Engineering, Governance. Every Issue has one owning team. Operations is the catch-all: an Issue with no `team:*` label, or more than one, is counted under Operations for triage (Product Authority, 2026-12-14). Project children are omitted: an Issue with `pmo:child` (or historical `pmo:task`) or a parent link is not a team-queue row.
3. **PMO parent projects** in this order: PMO tracked, PMO Pipeline, PMO Active. Tracked is every PMO-owned parent Issue (`team:pmo`, with or without a lifecycle label); Pipeline and Active are lifecycle sub-views. Child Issues are omitted from parent tiles.
4. There is no Other category. A team that is missing or ambiguous is a triage case for Operations, not a separate bucket.
5. An **assignment breakout** whose categories are mutually exclusive and sum to total open issues. The child category accounts for volume; it is not a team queue.

The Queue worklist page (#4451) shows what each queue works on next. It lists open Issues per queue in the order defined in `docs/reference/pmo/queue-worklist-views-and-tiers.md`: the Operations interrupt first, then each queue by tier and priority, held and waiting Issues last. It is built by `scripts/pmo-dashboard/queue-worklist.mjs` in the same run as the other pages, from the same Issue data, and `validate-dashboard.mjs` fails the build when its accounting does not balance. To change the order, change the Issue's labels; there is no override file. The page also lists Issues with no `team:*` label or more than one, so a PMO Admin can correct them.

The dashboard book page lists parent rows only. Its header counts are Active projects, Pipeline projects, open child Issues, and closed child Issues. Children are found through the parent task columns, not through a team queue.

The `teamQueues` JSON object is reporting-only (`totalOpenIssues`, `queues`, `pmoQueues`, `pmoTaskQueue`, `breakout`). GitHub search links follow the same filters.

The former owner URL (`https://wdhunter645.github.io/next-starter-template/pmo-dashboard/`) returns 404 after the repository rename to `wdhunter465/next-starter-template`. Use only the `wdhunter465.github.io` URLs above.

At PMO meeting startup, fetch the JSON first, parse it, validate the expected reporting fields and views, and disclose `generatedAt` freshness. If fetch, parse, validation, or freshness is unacceptable, use GitHub Issues directly. GitHub Issues always override the generated snapshot.

The JSON field `source` is expected to equal `github-issues`. Any different value requires direct GitHub verification before reporting.

## Source data and classification

### PMO tracking

```text
pmo label -> PMO-tracked record
no pmo label -> excluded from PMO portfolio reporting
```

A standalone portfolio row also requires a supported parent title classification, carries `pmo:parent`, and must not carry `pmo:child` or `pmo:assignment`.

Supported parent prefixes:

- `PROGRAM:`
- `PROJECT:`
- `PROGRAM CANDIDATE:`
- `STRATEGY:`
- `STRATEGY REVIEW:`

A project child Issue requires:

- `pmo:child`;
- a valid parent reference;
- lifecycle state;
- no `team:*` label;
- no `ops:*`, `eng:priority:*`, `pmo:priority:*`, or `pmo:pipeline-priority:*` label;
- no `pmo:parent` or `pmo:assignment`.

Child projects inside an active parent program may use:

```text
PROJECT: <parentProgramIssue>:<sequence> | <child project title>
```

The parent issue number, sequence, and display title are parsed from that syntax. Child projects remain nested under the parent and do not duplicate as standalone Pipeline rows.

Static `scripts/pmo-dashboard/pmo-tracked-inventory.json` may contain explicit non-state exclusions or offline fixture data. It must not prescribe live lifecycle, team, priority, stage, or closeout state.

## Dashboard grouping

Validation runs before placement.

```text
invalid required metadata -> repaired on the issue (no dashboard row)
pmo:active + team:pmo + pmo:priority:<n> -> Active
pmo:pipeline + team:pmo + pmo:pipeline-priority:<n> + one canonical pmo:stage:* -> Pipeline
pmo:closed + terminal GitHub state -> Completed
pmo:child + valid parent -> nested child accounting, not a standalone row
pmo:assignment -> excluded from Parent completion accounting
standalone Operations or Engineering qualification Issue -> excluded from PMO portfolio rows
```

Graduation Candidate is still Pipeline. It reports prepared maturity and does not authorize implementation.

### Sorting

- Active parents sort numerically by Active `pmo:priority:<n>`, then update time.
- Pipeline parents sort numerically by independent `pmo:pipeline-priority:<n>`, then Pipeline stage, then update time.
- Completed parents sort by close time, then update time.

### Child accounting

- `taskCount` equals linked valid `pmo:child` Issues (JSON field name is historical; it counts Child Issues, not a `task` Issue type).
- `tasksCompleted` counts linked children with `pmo:closed`.
- `% Complete = round(tasksCompleted / taskCount * 100)` when `taskCount > 0`.
- A peer Operations or Engineering preparation Issue, and any `pmo:assignment`, never contributes to child count or percentage.
- A child carrying team priority is a contract defect, corrected through authorized reconciliation.

## Metadata defect remediation

The dashboard does not list metadata defects (#5241). A defect is fixed on the Issue where it occurs: the post-merge closeout sets the final lifecycle label, and the issue-event repair check (#5242) repairs deterministic cases and otherwise comments once on the Issue. The builder still classifies defects. Set `PMO_DASHBOARD_REPAIR_REPORT=<path>` when running `build-dashboard.mjs` to write that classification to a separate file for the repair check and for tests; it is not part of the published data.

Typical defects include:

- missing or conflicting lifecycle;
- Active parent missing or conflicting `team:pmo` or PMO priority;
- Pipeline parent missing or conflicting `team:pmo`, Pipeline priority, or canonical stage;
- cross-namespace team or priority labels;
- Active `pmo:priority:*` on Pipeline;
- `eng:priority:*` on Pipeline or Active;
- any team priority on a child task;
- invalid parent reference or task math;
- Operations or Engineering peer work misclassified as a child;
- terminal GitHub state not reconciled to `pmo:closed`.

Remediation procedure:

1. Open the live Issue.
2. Determine whether it is an Active parent, Pipeline parent, project child, standalone Operations Issue, Engineering qualification Issue, or excluded record.
3. Compare its metadata with the lifecycle contract and queue policy.
4. Correct metadata only through authorized PMO reconciliation or the reviewed #2702 migration process.
5. Regenerate and validate output.
6. Confirm movement into the correct view only after the contract violation is gone.

Do not invent missing team, priority, stage, parent, or graduation decisions merely to make the dashboard green.

## Procedure

1. Read the current GitHub Issue and the canonical queue policy before changing metadata.
2. Confirm parent records use lifecycle-matching team and priority:
   - Active: `team:pmo` plus one `pmo:priority:<n>`;
   - Pipeline: `team:pmo` plus one `pmo:pipeline-priority:<n>`, plus one canonical stage.
3. Confirm child Issues have `pmo:child`, a valid parent, and no team-level priority.
4. When child rows (live `pmo:child`, or historical `pmo:task` until migration) carry prohibited labels and parent `taskCount` values are zero, dry-run then apply `node scripts/pmo-dashboard/reconcile-task-child-labels.mjs` (add `--apply` only after reviewing the plan). The script strips prohibited child queue/stage labels and reconciles lifecycle labels; it does not invent parent references. Script/runtime updates that rename `pmo:task` → `pmo:child` are separate follow-up work under #4070 non-goals.
5. Confirm Operations, Engineering qualification, and `pmo:assignment` Issues are not included in Parent child accounting.
6. On a feature branch, confirm **Validate PMO dashboard branch changes** runs the deterministic fixture successfully.
7. On `main`, scheduled (every 30 minutes), issue-state events, or manual **Build PMO dashboard** runs, confirm generation/validation of `site/pmo-dashboard/dashboard-data.json` and artifact upload.
8. Treat feature-branch fixture success as code-path evidence only. Use a live `main`, scheduled, issue-event, or manual build for current-inventory evidence.
9. Confirm **PMO dashboard CI deploy** consumes the build artifact (preferred) or, for emergency manual/push paths, regenerates via `run-dashboard-build.mjs`, then reports GitHub Pages readiness.
10. When Pages is unavailable or not configured for GitHub Actions, complete the one-time operator procedure below.
11. Prefer manually dispatching **PMO dashboard CI build** (deploy follows via `workflow_run`). Dispatch deploy directly only when an emergency publish is required without a preceding build.
12. Verify the published HTML and JSON URLs and record evidence on the controlling Issue.
13. Treat the dashboard as a reporting aid, never as authority to create or change priority.

## Refresh and validation

### Freshness contract

- GitHub Issues remain the live source of truth and always override the dashboard snapshot.
- **Primary freshness:** Issue open/reopen/close, label add/remove/change, assignment change, and relevant Issue edits trigger **PMO dashboard CI build** so ownership and lifecycle changes do not wait for the schedule (#3615).
- **Fallback / reconciliation:** scheduled build every 30 minutes remains for missed events or API lag.
- **Manual:** workflow_dispatch rebuild/repair remains available.
- Publish path uses a Pages **artifact** (not a repository commit of dashboard HTML/JSON), so dashboard generation cannot create a self-triggering commit loop.
- Concurrency is `cancel-in-progress` on a single build group so event bursts coalesce instead of stacking conflicting runs.
- At meeting startup, fetch the published JSON, check `generatedAt`, and fall back to Issues if freshness is unacceptable.

The checked-in `site/pmo-dashboard/dashboard-data.json` is a generated snapshot and may be stale. Use published Pages `generatedAt`, not the checked-in copy, for operator freshness.

The build workflow performs live generation and validation on `main`, scheduled, issue-event, and manual runs, then uploads an artifact. Deploy publishes that artifact to Pages (single build→deploy path). Feature-branch pushes use deterministic fixtures so unrelated live PMO metadata or transient API conditions do not block a proposed code change.

Target validation must reject or quarantine:

- missing identity or URL;
- invalid lifecycle/team/priority combinations;
- Pipeline without exactly one stage;
- team priority on child tasks;
- cross-namespace ownership;
- peer work counted as child work;
- invalid task math;
- prohibited legacy priority such as `pmo:priority:none` or Pipeline `pmo:priority:idea` after migration;
- missing Team queues total/breakout fields after #4620 (`totalOpenIssues`, `pmoTaskQueue`, `breakout` partition sum).

This how-to supersedes operator guidance that uses one PMO priority namespace for Active and Pipeline, requires priority on child tasks, treats Pipeline `pmo:priority:idea` as the target model, counts peer Operations/Engineering work as project completion, resolves ownership from Issue-body `Owner / Agent` text over `agent:*` labels, or describes the dashboard as schedule-only without issue-event refresh.
