---
Doc Type: Explanation
Audience: Bill, Governance, Cursor, repository maintainers
Authority Level: Supporting explanation of the adopted 2027 release process; the rules are in docs/governance/DELIVERY-AND-RELEASE.md
Owns: The explanation of the 2027 planned release process: Model B release units, freeze exceptions, change assessment, and how emergencies sit beside it
Does Not Own: Delivery models, promotion profiles, merge authority, rollback policy or emergency procedure (owned by the documents named below), live CI behavior, Cloudflare configuration, or any current rule
Canonical Reference: /docs/governance/DELIVERY-AND-RELEASE.md
Related Issues: #4764, #5367, #6347, #4743
Last Reviewed: 2026-12-27
---

# Planned release process for 2027

This document explains how LGFC moves planned changes to Production during 2027. It changes no rule and no setting. Product Authority adopted the process and the rules were merged into `docs/governance/DELIVERY-AND-RELEASE.md` (#6306, #6308); that document is the authority and this one explains it. Three decisions are still open (see Decisions for review).

![Flow of the release process: seven steps, one approval, one emergency path](planned-release-process-2027-flow.svg)

*Figure note (2026-12-27): step 6 in the figure still reads "Safe change window". Read it as "Named exception": from the freeze, Product Authority names the exception and merges. The figure itself is updated in a follow-up, because the DIATAXIS folder audit requires a document header an SVG cannot carry.*

## The short version

Many small, reviewed pull requests are collected and tested together on a component branch and its Preview. They reach Production as one promotion pull request, which Product Authority approves.

The mechanism already exists. It is Model B in `docs/governance/DELIVERY-AND-RELEASE.md`. Model B is the default for planned 2027 work. The Product Authority freeze rule applies: the website is frozen from the 2026-12-31 freeze date, freeze exceptions are one-off approvals by Product Authority, and there is no standing change window. From 2027-01-01 Product Authority alone approves and merges every pull request; there is no CMO alternate (#6347).

## Direction this process follows

Product Authority, 2026-11-19 (#4764):

- Targeted changes will still be needed in phases through 2027. Each is assessed rigorously.
- Code is built and tested as packages on non-production Preview.
- Packages are promoted to Production as single larger blocks, all at one time.

Product Authority, 2026-12-16 (#5367):

- The full website freeze begins 2026-12-31.
- Freeze exceptions are approved only by Bill (Product Authority), each reviewed as a one-off.
- There is no standing change window.

Product Authority, 2026-12-27 (#6347, #4743):

- Production launch is 2027-01-01. The planned timeline is broken and preparation continues as fast as possible.
- From 2027-01-01 every pull request approval and merge comes from Product Authority alone. There is no alternate CMO role.
- A launch with a hard date is exempt from the freeze for as long as that launch date is a Go. The fundraiser publish on 2027-01-15 is such a date and is a Go today. Each pull request that launch needs is still approved and merged by Product Authority.

The earlier 2026-11-19 wording that named a 2027-01-01 freeze and a safe change window is superseded by the 2026-12-16 decision. The 2026-12-31 freeze date and the 2027-01-01 rule above both stand: the freeze date is the day before launch, and the approval rule applies from launch day.

The 2027 dates the process supports:

| Date | Event |
| --- | --- |
| 2026-12-31 | Full website freeze begins |
| 2027-01-01 | Website production launch |
| 2027-01-15 | Fundraiser soft start: the Givebutter campaign is published first, then the website fundraiser section. Hard date, exempt from the freeze while it is a Go. Gifts from this date count in the totals |
| 2027-02-01 | Fundraiser announcement; encourages participant registration and mentions the soft start |
| 2027-03-25 | Fundraiser hard start for public marketing (runs to 2027-06-07); auction announcement |
| 2027-05-28 | Auction launch begins (runs to 2027-06-07) |
| 2027-06-08 | Activity wrap-up: fundraiser total and prize winners (later if information is slow to aggregate) |
| 2027-06-30 | The Givebutter key and the campaign are retired |

## What already exists

| Need | Existing mechanism | Where it is defined |
| --- | --- | --- |
| Collect many reviewed changes before Production | Model B: child PRs into `component/<release-unit>` | `docs/governance/DELIVERY-AND-RELEASE.md` |
| One Production approval for the whole batch | Model B promotion PR from the component branch to `main` | `docs/governance/DELIVERY-AND-RELEASE.md` |
| A qualification barrier before Production | Promotion Candidate profile and Go/No-Go | `docs/governance/DELIVERY-AND-RELEASE.md` |
| Step-by-step procedure | Run Model B component release | `docs/how-to/delivery/run-model-b-component-release.md` |
| Rollback | Multi-step rollback package, finalized before the promotion PR | `docs/how-to/delivery/run-model-b-component-release.md` |
| Preview data isolation | Preview and component deploys bind the development database `lgfc-litedev` | `docs/reference/platform/component-environment-isolation.md` |
| Emergencies | Emergency recovery, stabilize first | `docs/how-to/ops/run-emergency-recovery.md` |

## What the process adds

1. **Model B is the default for 2027 planned work.** A change that is not an emergency and not documentation-only goes into a release unit. Model A (one PR straight to `main`) is kept for work that cannot wait, and only with a named freeze exception after 2026-12-31.
2. **One release unit per planned milestone.** For example one for the launch and one for each later date in the table above, each with its own component branch and project/master Issue.
3. **Freeze exceptions, not a standing window.** After 2026-12-31 a promotion PR merges to `main` only when Product Authority names that exception on the Issue, and Product Authority merges it. A launch with a hard date that is a Go counts as named. There is no recurring slot.
4. **Change timing is classified by impact.** Product Authority recorded on 2026-12-02 that some changes may be made immediately and others only after hours. The 2026-12-16 freeze rule is the current timing rule.
5. **A change assessment.** From the freeze date every change entering a release unit is assessed before it is accepted, and the assessment is recorded on its Issue. What the assessment asks is an open decision below.

## The steps

These are the Model B steps in plain order. The how-to has the detail.

1. **One Issue.** The Issue records scope, the file list, acceptance and rollback before work starts.
2. **One pull request per Issue.** Child PRs target the component branch. CI checks and independent review run as they do today. A child that touches a protected stop (`.github/CODEOWNERS`, `wrangler*.toml`, `functions/api/auth/**`, or a workflow that reaches secrets or Production) needs independent review before it integrates. Other protected paths (for example `migrations/**`, `scripts/ci/**`, `functions/api/admin/**`, `docs/governance/**`) integrate into the component branch automatically and are reviewed on the promotion PR, which needs an independent approved review when its diff still contains them.
3. **Collect on the component branch.** Merged work builds on a Preview. It does not reach Production.
4. **Qualify the batch.** The whole set is tested together on Preview as a Promotion Candidate. A material failure returns the candidate to Development through new Issues and pull requests.
5. **One promotion pull request.** It promotes the exact approved candidate from the component branch to `main`, with no new feature work. Product Authority approves it.
6. **Merge only as a named freeze exception.** After 2026-12-31 the merge deploys the site only when Product Authority has named that exception, and Product Authority makes the merge. Database migrations are applied by `d1-migrations.yml`, which runs on a push to `main`, so under Model B they apply when the promotion PR merges.
7. **Verify Production.** The Production audit must pass. If it does not, the rollback package is run.

## The promotion pull request must show

- [ ] Every Issue and child pull request in the release unit, with links
- [ ] The exact candidate identity and the `main` commit it was last synchronized with
- [ ] Preview test results for the whole batch, with the date
- [ ] Each database change, its order, and a note that old and new code both work
- [ ] Evidence that each migration was applied and tested on `lgfc-litedev` before the promotion (see Database changes)
- [ ] The finalized multi-step rollback package and who runs it
- [ ] The named freeze exception from Product Authority, when the merge is after 2026-12-31
- [ ] The change assessment for each change in the unit
- [ ] Known risks and anything deliberately left out
- [ ] The Go/No-Go record

## Database changes

Batching raises one risk: a database change can reach Production data before the code that uses it. Two facts about the current setup shape the answer (checked against `.github/workflows/d1-migrations.yml` on 2026-11-19, Cursor feedback on #5367):

- `d1-migrations.yml` runs only on a push to `main`. On that push it applies migrations to Production (`lgfc_lite`) and to the development database (`lgfc-litedev`) in the same run.
- A child pull request that adds a migration and merges into a component branch therefore does not run that workflow. Until the promotion merges, `lgfc-litedev` does not have the new migration, so a Preview of the component branch runs new code against the old schema, and the migration is never tested before it reaches Production.

This is a known gap: the first design assumed migrations could be tested on Preview first. The options, for a decision below:

1. **Manual step:** an operator applies the component branch's migrations to `lgfc-litedev` (`wrangler d1 migrations apply lgfc-litedev --remote --env preview`) before qualification, and records it in the promotion evidence.
2. **A component-scoped job:** a workflow that applies a component branch's migrations to `lgfc-litedev` when a child merges. It reaches a database with a secret, so it is a protected stop and needs its own Issue and review.

Either way, `lgfc-litedev` is one database shared by every component branch and Preview. Two release units in flight at once would write their migrations to the same schema, so only one release unit with database changes is in qualification at a time.

Each change is also written so old and new code both work (add first, remove in a later release). The isolation document says isolation is not claimed until the dashboard Preview `DB` binding matches `lgfc-litedev`; that is a hard gate before the first release unit is named, not a reminder.

## Emergencies

An emergency is Production unavailable, unsafe or materially degraded. It follows the existing emergency recovery procedure, which stabilizes first and does not wait for a freeze exception. The result is merged back into the active component branch the same day so the next promotion does not undo it.

## What is done and what is still open

Each open item needs its own Issue and pull request.

1. **Done:** the calendar, freeze-exception and emergency rules are adopted in `docs/governance/DELIVERY-AND-RELEASE.md` (#6306, #6308).
2. **Done (2026-12-27):** Preview and Production isolation evidence at revision `093c948`, recorded on #2093 with Product Authority's Go. Confirm the dashboard Preview `DB` binding matches `lgfc-litedev` before the first release unit is named.
3. **Open:** what the change assessment asks (#6311).
4. **Open:** how migrations reach `lgfc-litedev` during the child phase (#6312; see Database changes).
5. **Open:** a required check on promotion PRs (head `component/**`, base `main`) that fails unless Product Authority has named the exception (#6313). It is a Production-tier change.
6. Name the first release unit and open its project/master Issue.

## Decisions for review

| # | Decision | Record |
| --- | --- | --- |
| 1 | Window frequency | Settled 2026-12-16: no standing change window. Freeze exceptions are one-off approvals by Product Authority. |
| 2 | Blackout days | Settled 2026-12-16 as a full website freeze from 2026-12-31, with one-off exceptions only. The earlier Tuesday slot and blackout list were not adopted. |
| 3 | What the change assessment asks | Open (#6311): for example risk, test evidence, rollback and whether it can wait for the next unit. |
| 4 | Who may declare an emergency | Product Authority only. |
| 5 | Start date | Settled: the freeze date is 2026-12-31 and the approval rule (Product Authority alone) applies from 2027-01-01. The wording in `DELIVERY-AND-RELEASE.md` names only the 2026-12-31 date; aligning it is a governance follow-up. |
| 6 | What stays on Model A | Work that cannot wait, and only with a named freeze exception after 2026-12-31. Documentation-only work stays on Model C. |
| 7 | Freeze-exception enforcement | Open (#6313): a check on promotion PRs. Without it the freeze is a rule followed by the approver, which does not block a mistaken merge. |
| 8 | Migrations during the child phase | Open (#6312): a manual step with recorded evidence, or a component-scoped job (a protected stop). Only one release unit with database changes in qualification at a time. |
