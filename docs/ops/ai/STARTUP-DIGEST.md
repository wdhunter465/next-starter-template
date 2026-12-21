---
Doc Type: Operational Rules
Audience: Human + AI
Authority Level: Pointer
Owns: One-page startup orientation: full-read chain, startup step pointers, report owners, stop/protected-boundary owners, and on-demand domain table
Does Not Own: Constitution, role map, shared execution law, product mechanics, or domain policy
Canonical Reference: /docs/governance/AGENT-EXECUTION.md
Related Issues: #5584, #5583, #5587, #5513, #6182, #6224
Last Reviewed: 2026-12-18
---

# Startup digest

Pointer only (#5584). Every rule lives in its owner. Do not treat this file as a second policy.

## Mandatory full-read chain

Before any repository work, read these in order:

1. `AGENTS.md` (entry / routing authority)
2. `docs/ops/ai/STARTUP-DIGEST.md` (this file)
3. `docs/governance/REPOSITORY-AUTHORITY.md` (constitution)
4. `docs/governance/AGENT-TEAM.md` (roles and work-selection order)
5. `docs/governance/AGENT-EXECUTION.md` (shared execution law; startup framework; session lifecycle)
6. The active product rules file (`docs/ops/ai/CURSOR-RULES.md`, `docs/ops/ai/CLAUDE-CODE-RULES.md`, `docs/ops/ai/COPILOT-RULES.md`, or `docs/ops/ai/GROK-BOT-RULES.md`; retired pointers stay historical only)

`docs/ops/ai/CORE-RULES.md` is a compatibility pointer, not a second policy. `context.md` and every domain document load on demand through the table below. Claude Code and Cursor use this same digest.

## Startup steps and reports

Shared steps, what startup never authorizes, and Session lifecycle: `docs/governance/AGENT-EXECUTION.md` (PRODUCT STARTUP FRAMEWORK; Session lifecycle). Product report formats and product-only connection checks: the active product rules file. Ending startup is not idle; Claude Code too takes over and works the queue after its two reports, with no wait for a topic (#5513 as amended 2026-12-20, #6224).

## Stops and protected boundaries

Hard stops and mandatory stop conditions: `docs/governance/AGENT-EXECUTION.md`. Merge tiers and protected Production decisions: `docs/governance/REPOSITORY-AUTHORITY.md` (Merge authority). Current role holders and CMO: `docs/governance/AGENT-TEAM.md`.

## Read when the task needs it

| Task | Owner |
| --- | --- |
| Orientation (stack, vendors) | `context.md` |
| Role or approval | `docs/governance/AGENT-TEAM.md`; `docs/reference/agents/implementation-authority-contract.md` |
| Product / design | `docs/governance/PRODUCT-AND-DESIGN.md`; `docs/reference/design/**` |
| PMO / portfolio | `docs/governance/PMO-PORTFOLIO.md` |
| Delivery / promotion | `docs/governance/DELIVERY-AND-RELEASE.md` |
| Platform / environment | `docs/governance/PLATFORM-AND-ENVIRONMENT.md` |
| CI / verification | `docs/governance/CI-AND-VERIFICATION.md` |
| Admin / communication | `docs/governance/ADMINISTRATION-AND-COMMUNICATIONS.md` |
| Day-2 / recovery | `docs/governance/OPERATIONS-AND-RECOVERY.md` |
| Runner / controller | `docs/reference/ci/repository-runner-contract.md` |
| PR work | `.agents/skills/lgfc-pr-governance/SKILL.md`; `.github/pull_request_template.md`; product how-to |
| Model A/B execution | `docs/how-to/agents/run-model-a.md`; `docs/how-to/agents/run-model-b.md` |
| Approved assignment fidelity | `docs/governance/standards/AGENT-EXECUTION-FIDELITY.md`; `docs/templates/agent-assignment-template.md` |
| Queues / collaboration events | `docs/governance/WORK-QUEUES-AND-COLLABORATION.md` |
| Lanes / profiles | `docs/reference/operations/operating-lanes-and-promotion-profiles.md` |
| Cursor Local wake / queue file | `docs/ops/ai/CURSOR-RULES.md`; `docs/reference/ci/cursor-ready-queue-contract.md` |
| Cursor Local read gate | `docs/ops/ai/CURSOR-RULES.md` (Startup read gate); `.agents/startup/read-manifest.json` (`cursor` group); `scripts/cursor-wake/hooks/*` |
| Claude Code read gate / catch-up | `docs/ops/ai/CLAUDE-CODE-RULES.md`; `.agents/startup/read-manifest.json` (`startup` group) |
| Social connectors (Zapier, Buffer) | `docs/how-to/ops/social-connectors.md` |
| Social post content rule (Gehrig related, announcements on planned dates, no technical information) | `docs/reference/operations/social-posting-strategy-revised-2026-11.md` (Content rule) |
