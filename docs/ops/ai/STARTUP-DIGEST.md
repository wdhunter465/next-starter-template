---
Doc Type: Operational Rules
Audience: Human + AI
Authority Level: Pointer
Owns: One-page startup orientation: full-read chain, startup step pointers, report owners, stop/protected-boundary owners, and on-demand domain table
Does Not Own: Constitution, role map, shared execution law, product mechanics, or domain policy
Canonical Reference: /docs/governance/AGENT-EXECUTION.md
Related Issues: #5584, #5583, #5513
Last Reviewed: 2026-12-01
---

# Startup digest

Pointer only (#5584). Every rule lives in its owner. Do not treat this file as a second policy.

## Mandatory full-read chain

Before any repository work, read these in order (entry router: `AGENTS.md`):

1. `docs/ops/ai/STARTUP-DIGEST.md` (this file)
2. `docs/governance/REPOSITORY-AUTHORITY.md` (constitution)
3. `docs/governance/AGENT-TEAM.md` (roles and work-selection order)
4. `docs/governance/AGENT-EXECUTION.md` (shared execution law; startup framework; session lifecycle)
5. The active product rules file (`docs/ops/ai/CURSOR-RULES.md`, `docs/ops/ai/CLAUDE-CODE-RULES.md`, `docs/ops/ai/COPILOT-RULES.md`, or `docs/ops/ai/GROK-BOT-RULES.md`; retired pointers stay historical only)

`docs/ops/ai/CORE-RULES.md` is a compatibility pointer, not a second policy. `context.md` and every domain document load on demand through the table below. Claude Code and Cursor use this same digest.

## Startup steps and reports

Shared steps, what startup never authorizes, and Session lifecycle: `docs/governance/AGENT-EXECUTION.md` (PRODUCT STARTUP FRAMEWORK; Session lifecycle). Product report formats and product-only connection checks: the active product rules file. Ending startup is not idle except Claude Code waiting for the session topic (#5513).

## Stops and protected boundaries

Hard stops and mandatory stop conditions: `docs/governance/AGENT-EXECUTION.md`. Merge tiers and protected Production decisions: `docs/governance/REPOSITORY-AUTHORITY.md` (Merge authority). Current role holders and CMO: `docs/governance/AGENT-TEAM.md`. Do not self-merge a Production-tier PR you implemented.

## Read when the task needs it

| Task | Owner |
| --- | --- |
| Orientation (stack, vendors) | `context.md` |
| Product / design | `docs/governance/PRODUCT-AND-DESIGN.md`; `docs/reference/design/**` |
| PMO / portfolio | `docs/governance/PMO-PORTFOLIO.md` |
| Delivery / promotion | `docs/governance/DELIVERY-AND-RELEASE.md` |
| Platform / environment | `docs/governance/PLATFORM-AND-ENVIRONMENT.md` |
| CI / verification | `docs/governance/CI-AND-VERIFICATION.md` |
| Admin / communication | `docs/governance/ADMINISTRATION-AND-COMMUNICATIONS.md` |
| Day-2 / recovery | `docs/governance/OPERATIONS-AND-RECOVERY.md` |
| PR work | `.agents/skills/lgfc-pr-governance/SKILL.md`; `.github/pull_request_template.md`; product how-to |
| Queues / collaboration events | `docs/governance/WORK-QUEUES-AND-COLLABORATION.md` |
| Lanes / profiles | `docs/reference/operations/operating-lanes-and-promotion-profiles.md` |
| Cursor Local wake / queue file | `docs/ops/ai/CURSOR-RULES.md`; `docs/reference/ci/cursor-ready-queue-contract.md` |
| Claude Code read gate / catch-up | `docs/ops/ai/CLAUDE-CODE-RULES.md`; `.agents/startup/read-manifest.json` |
