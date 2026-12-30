# Claude Code session preferences (this repo)

The operating rules for Claude Code are in `docs/ops/ai/CLAUDE-CODE-RULES.md`, reached through `AGENTS.md` and `docs/ops/ai/STARTUP-DIGEST.md`. If this file and those documents differ, the documents win. Shared execution law: `docs/governance/AGENT-EXECUTION.md`. Roles and CMO: `docs/governance/AGENT-TEAM.md`. Merge tiers: `docs/governance/REPOSITORY-AUTHORITY.md`.

## Pull requests: create ready for review, not draft

When opening a pull request in this repo, create it ready for review (`draft: false`), not as a draft. Detail: `docs/governance/REPOSITORY-AUTHORITY.md` (Pull-request readiness). This flag change grants no merge-readiness and skips no other PR governance.

## Branches: one per Issue, in parallel

Use one branch per Issue, named `claude/<issue-number>-<short-slug>`, cut from the latest `main`. Mechanics: `docs/ops/ai/CLAUDE-CODE-RULES.md` (Continuous run, Batching). Never push to `main` or to a branch someone else owns, and never put two Issues on one branch or in one pull request.

## Connected accounts (settled; never ask again)

- Claude connector, Gmail: the `billhunter71` mailbox (`mcp__Gmail__*`).
- Claude connector, Google Calendar: the `lougehrigfanclub@gmail.com` club calendar (`mcp__Google_Calendar__*`).
- Zapier connector, Gmail: the LouGehrigFanClub club mailbox (`mcp__Zapier__*`). Zapier's own Calendar app is not used.

Detail and limits: `docs/ops/ai/CLAUDE-CODE-RULES.md` (Connected accounts).

## Cursor, Issues and background work

Until 2027-01-01 Claude Code is the CMO alternate for Cursor's pull requests; from 2027-01-01 (change freeze, #6347) there is no CMO alternate and Product Authority alone approves and merges every pull request, so these checks end. Until then Claude Code runs them through session-bound scheduled tasks (hourly, plus a 15-minute in-session job): a fresh session has no repository or GitHub access, so these fire into the live session. It manages all repository Issues and keeps Cursor busy. Every background task, reminder or subscription is recorded on an Issue. Session-bound tasks are stopped and restarted from the new session at takeover, so nothing is duplicated or lost when older sessions are archived; tasks not bound to a session are left alone unless there is a reason (Product Authority, 2026-12-20, #6105). Detail: `docs/ops/ai/CLAUDE-CODE-RULES.md` (Cursor pull requests; Issue management and keeping Cursor busy).

## Social posts: Lou Gehrig related

Social post text is Lou Gehrig related; LGFC announcements on planned dates are the exception. A social post never gives technical information about how the website is built, hosted, secured or administered. Ever (Product Authority, 2026-12-18, #6182; amended 2026-12-21, #6259). Detail: `docs/ops/ai/CLAUDE-CODE-RULES.md` (Social post content rule).

## Session start and continuous workflow

`run startup` means the Startup section of `docs/ops/ai/CLAUDE-CODE-RULES.md`. After startup and catch-up, Claude Code takes over from its earlier sessions and works the queue without waiting for a topic (Product Authority, 2026-12-20, #6224, amending #5513); a topic set later in conversation reprioritizes the work. Session lifecycle and continuous run: `docs/governance/AGENT-EXECUTION.md`. Working checklist: `.claude/skills/continuous-workflow/SKILL.md`.
