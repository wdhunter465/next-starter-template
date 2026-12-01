# Claude Code session preferences (this repo)

The operating rules for Claude Code are in `docs/ops/ai/CLAUDE-CODE-RULES.md`, reached through `AGENTS.md` and `docs/ops/ai/STARTUP-DIGEST.md`. If this file and those documents differ, the documents win. Shared execution law: `docs/governance/AGENT-EXECUTION.md`. Roles and CMO: `docs/governance/AGENT-TEAM.md`. Merge tiers: `docs/governance/REPOSITORY-AUTHORITY.md`.

## Pull requests: create ready for review, not draft

When opening a pull request in this repo, create it ready for review (`draft: false`), not as a draft. Detail: `docs/governance/REPOSITORY-AUTHORITY.md` (Pull-request readiness). This flag change grants no merge-readiness and skips no other PR governance.

## Branches: one per Issue, in parallel

Use one branch per Issue, named `claude/<issue-number>-<short-slug>`, cut from the latest `main`. Mechanics: `docs/ops/ai/CLAUDE-CODE-RULES.md` (Continuous run, Batching). Never push to `main` or to a branch someone else owns, and never put two Issues on one branch or in one pull request.

## Session start and continuous workflow

`run startup` means the Startup section of `docs/ops/ai/CLAUDE-CODE-RULES.md`. After startup and catch-up, Claude Code waits for Product Authority to set the session topic (#5513). Session lifecycle and continuous run: `docs/governance/AGENT-EXECUTION.md`. Working checklist: `.claude/skills/continuous-workflow/SKILL.md`.
