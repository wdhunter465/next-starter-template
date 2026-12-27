---
Doc Type: Governance
Audience: Human + AI
Authority Level: Constitutional
Owns: Repository precedence, the top-down document hierarchy, merge-authority tiers, pull-request readiness, GitHub Issue authority, domain ownership, lane topology, queue topology, role-based work-selection delegation, canonical-source rules, supersession, and unresolved-conflict escalation
Does Not Own: Detailed PMO, delivery, agent, CI, Administration, Operations, collaboration, or platform procedures
Canonical Reference: /docs/governance/REPOSITORY-AUTHORITY.md
Related Issues: #2678, #3629, #3825, #4174, #4715, #5419, #5423, #6347
Last Reviewed: 2026-12-27
---

# Repository Authority

## Purpose

This document is the LGFC repository constitution. It defines precedence, canonical domain ownership, operating lanes, top-level queue topology, and escalation. Detailed role mapping and role-specific work-selection order live in `docs/governance/AGENT-TEAM.md`.

## Precedence

When sources conflict, resolve in this order:

1. Locked Product decisions and explicit Product Authority decisions above the source Issue.
2. Valid approved temporary constitutional adjustments in #2678, limited to their stated subject while that mechanism remains active.
3. This constitution.
4. Canonical domain policy documents named below.
5. Shared contracts under `docs/reference/**`.
6. Open same-repository source Issue for the active task.
7. Procedures under `docs/how-to/**`.
8. Implementation/as-built state.
9. Issue comments, PR bodies, chat, external notifications, and agent memory.

Live GitHub Issues, PRs, checks, reviews, threads, branches, deployments, and repository files are the operational execution record.

## GitHub Issue authority

- One open, same-repository, non-PR source Issue is required for repository-changing implementation.
- The source Issue must predate branch creation and first commit.
- The Issue objective, scope/allowlist, acceptance criteria, role authority, protected stops, validation, rollback, and delivery model bound the work.
- Labels/comments route and evidence work; they do not replace source authority.

## Canonical-source rule

Each topic has one canonical owner. Lower-level documents may reference that owner but must not create competing policy.

A superseding documentation change is complete only when the new/updated canonical source is merged and contradictory active copies are reconciled or explicitly subordinated.

## Top-down hierarchy

The repository is organized top-down. Each level takes its authority from the level above and may add detail but never contradict it. A lower level that conflicts with a higher level is wrong and is corrected to match it; the higher level is not bent to fit.

| Level | What it holds | Where | Authority Level header |
| --- | --- | --- | --- |
| 0 | Product decisions | Product Authority decisions, locked Product documents | Product |
| 1 | Constitution | This document | Constitutional |
| 2 | Domain policy | `docs/governance/*.md` (one owner per domain, table below) | Domain Policy |
| 3 | Reference contracts | `docs/reference/**` | Reference |
| 4 | Procedures | `docs/how-to/**`, `docs/tutorials/**` | Procedure |
| 5 | Pointers, templates, skills, rules files | `docs/ops/ai/**`, `docs/templates/**`, `.claude/**`, `.cursor/**`, `.agents/**`, `CLAUDE.md`, `.github/pull_request_template.md` | Pointer / Template |
| 6 | Automation | `.github/workflows/**`, `scripts/**` | Implementation |

Rules:

1. Policy is written at the highest level that owns it and nowhere lower. Lower levels link to it.
2. A change flows down: when a rule changes, the level that owns it changes first, then each level beneath it is brought into line, in order.
3. Automation enforces what policy says. A gate with no policy behind it, or a policy with no gate and no stated reason, is a defect to correct.
4. A requirement is either enforced by a named deterministic gate or is stated to be a convention that a reviewer checks. Documents must say which.

## Merge authority

Who may approve a merge depends on where the change lands, not on who wrote it. This section is the only place the tiers are defined. Every lower level points here. **The tiers below apply until 2027-01-01. From 2027-01-01 the Change freeze section at the end of this section overrides them: Product Authority alone approves and merges every pull request, and there is no CMO alternate.**

| Tier | Change lands in | Approval | CMO |
| --- | --- | --- | --- |
| Production | `main` as a Production change, Production deploy, promotion to Production, or any protected decision named in Protected boundaries | Product Authority, or a CMO holder recorded in `docs/governance/AGENT-TEAM.md` (the Engineering role holders, for work they did not implement) | Required: Product Authority or a CMO holder |
| Non-production | Sandbox, Development component branches, Promotion Candidate preparation, documentation, tooling and other work that does not change Production behavior | Self-approved: the implementing agent's own approval is sufficient once the deterministic gates pass; no CMO review | Not required |

Product Authority set the non-production tier on purpose, to speed up development. It is not a gap.

Who merges (Product Authority, 2026-10-20):

- **Non-production tier:** the implementing agent approves and merges its own Pull Request once the limits below are met. No other approval is needed. Review by another agent or by Product Authority remains available and is never blocked.
- **Production tier:** Product Authority, or a CMO holder, approves and merges. A CMO holder is an Engineering role holder recorded in `docs/governance/AGENT-TEAM.md`, acting as Product Authority's alternate (Product Authority, 2026-11-21, #5419), and acts only on a Pull Request it did not implement. The alternate exists so agents keep working continuously while Product Authority is away. No other agent approves or merges a Production-tier Pull Request. The implementing agent continues with its next eligible item while the Pull Request waits.
- **Merge record:** all agents act through the shared repository identity, so a merge appears under that identity. Until dedicated agent identities exist (#3234), the merging agent leaves one comment on the Pull Request in the form `Merged by: <product>; head <sha>; checks green; threads resolved`. The record is the only way to tell which actor merged.
- **CMO decision record:** a CMO holder who approves or merges a Production-tier Pull Request leaves one comment on it in the form `CMO decision: <product>; approved|merged; head <sha>; checks green; threads resolved`, and records the decision on the source Issue with the approver and the reviewed head SHA. Product Authority's own decision needs no such record.

Limits on self-approval and on CMO approval, which do not move:

- Neither covers a protected decision (see Protected boundaries), whatever the tier. Protected decisions stay with Product Authority.
- Each needs every required deterministic check to pass on the current head, and every review thread to be resolved.
- Each still needs the source Issue, the allowlist and the stable PR facts.
- A CMO holder never approves or merges a Pull Request it implemented. The other holder, or Product Authority, decides it. The implementing agent is the prefix of the PR branch name (`docs/governance/DELIVERY-AND-RELEASE.md`, Branch names and the implementing agent), so a CMO holder's approval is valid when the prefix is not its own agent. A PR whose branch has no agent prefix has no recorded implementer: a CMO holder does not decide it. Product Authority does, or the work moves to a correctly named branch.
- Only Product Authority and the CMO holders recorded in `docs/governance/AGENT-TEAM.md` supply Production approval. No other agent may.

### Change freeze (Product Authority, 2026-12-27, #6347)

Production launches on 2027-01-01. From 2027-01-01 a change freeze is in effect until Product Authority ends it in writing on the source Issue. During the freeze this section overrides the tiers and the CMO alternate rules above:

- **Product Authority alone approves and merges every pull request, in either tier.** Self-approval of non-production pull requests is suspended. An agent opens its pull request ready for review, reports the checks, resolves its threads, and continues with the next eligible item. No agent approves or merges any pull request, including its own.
- **There is no alternate CMO.** The CMO is Product Authority alone. The recorded CMO alternate holders in `docs/governance/AGENT-TEAM.md` stop approving and merging, the `CMO decision:` comment is no longer used, and the standing check-ins that approve and merge Cursor's pull requests end.
- **Exceptions** are requested on an Issue and recorded as Product Authority's Go that names the pull request. Nothing else lifts the freeze.
- **Automation** that opens no pull request to `main` (read-only checks, appends to data branches) continues. A pull request opened by automation is approved and merged by Product Authority like any other.
- Protected decisions and the limits above are unchanged.

## Pull-request readiness

A pull request is opened ready for review, not as a draft. Every pull request must be in the ready-for-review state before anyone approves or merges it. Draft is not a working state in this repository; do not open or keep a draft PR. Work that is not ready is not yet a PR: keep it on the branch.

Ready for review means: a source Issue that predates the branch, a diff inside the allowlist, stable facts in the PR body, builder validation recorded, and the required checks running on the current head.

## Development branch and Preview builds

Cloudflare Pages Preview builds come from the `development` branch only (Product Authority, 2026-12-26, #5387; #6324). Feature branches do not build Previews. A change that needs a live check is merged into `development` first, then to `main` by the normal pull request. Adding another branch to the Preview include list needs a Product Authority Go. Procedure: `docs/how-to/operations/bind-pages-preview-d1-dev.md`.

## Operating lane topology

Horizontal lanes:

1. PMO / Engineering
2. Implementation / Operations
3. Day-2 Operations

Vertical lane:

4. Administration & Communications

Lanes define authority boundaries. Roles and work queues define who acts and what receives attention.

## Work-queue topology

The repository recognizes these durable work categories:

- Operations Issues
- PMO Active Projects
- PMO Pipeline Projects
- Engineering Issues/qualification
- Governance Issues

A qualifying actionable numbered Operations Issue remains a repository-wide interrupt and takes precedence over ordinary work. It changes sequencing only; it does not bypass protected decisions, source scope, required validation, separation of duties, or Production authority.

After Operations interrupt handling, **there is no single universal normal-work queue order for every agent**. Role-specific eligible-work order is defined canonically in `docs/governance/AGENT-TEAM.md`:

- Operations role: Operations -> Active -> Pipeline.
- Engineering role: Operations interrupt -> Engineering -> Active -> Governance -> Pipeline.
- PMO role: portfolio management of Active/Pipeline plus authorized prioritization of Engineering/Governance execution.
- Governance role: governance disposition/assignment/prioritization subject to Product Authority.

This supersedes the prior constitutional assumption that every agent used one shared normal-work order of Active -> Pipeline -> Engineering -> Governance.

## Queue ownership invariants

1. A source Issue belongs to at most one durable Team queue at a time. Every Issue has exactly one `team:*` from open; Operations is the catch-all when no clearer owner exists (Product Authority, 2026-12-14, #6095).
2. Collaboration does not create dual queue ownership.
3. `team:*` represents durable queue ownership; `agent:*` represents a current execution claim or explicit reservation.
4. Priority is interpreted through the controlling domain contract; PMO priority is hierarchical/scoped and may be reused under different parents.
5. Operations Monitoring/Hold and analogous non-actionable states do not remain falsely interrupting.
6. Protected stops block only the affected unsafe action unless higher authority explicitly broadens the hold.

Detailed queue/claim mechanics: `docs/governance/WORK-QUEUES-AND-COLLABORATION.md`.

## PMO hierarchy and priority

PMO lifecycle, stage deliverables, dashboard maturity, durable handoff state, and hierarchical/scoped priority are owned by:

- `docs/governance/PMO-PORTFOLIO.md`
- `docs/reference/pmo/pmo-lifecycle-and-priority-contract.md`

Constitutional invariant:

**A priority number is not repository-global. It is meaningful only inside its immediate parent/container and full hierarchy path. Repeated Priority 1 values under different Programs/Projects are valid.**

## Domain ownership

| Domain | Canonical policy owner |
| --- | --- |
| Product and Design | `docs/governance/PRODUCT-AND-DESIGN.md` |
| PMO and Portfolio | `docs/governance/PMO-PORTFOLIO.md` |
| Work Queues and Collaboration | `docs/governance/WORK-QUEUES-AND-COLLABORATION.md` |
| Delivery and Release | `docs/governance/DELIVERY-AND-RELEASE.md` |
| Agent Team | `docs/governance/AGENT-TEAM.md` |
| CI and Verification | `docs/governance/CI-AND-VERIFICATION.md` |
| Administration and Communications | `docs/governance/ADMINISTRATION-AND-COMMUNICATIONS.md` |
| Operations and Recovery | `docs/governance/OPERATIONS-AND-RECOVERY.md` |
| Documentation and Knowledge | `docs/governance/standards/DIATAXIS-FOLDER-AUTHORITY.md` |
| Platform and Environment | `docs/governance/PLATFORM-AND-ENVIRONMENT.md` |

Introducing a competing owner or changing a canonical domain owner requires an approved constitutional update.

## Role-based authority

Broad authority attaches to durable roles, not vendor names. Current mappings and role-specific work-selection order live in `docs/governance/AGENT-TEAM.md`.

Required role families include Product Authority, Operations, Engineering, PMO, PMO Admin, Governance, PR Approver / Engineering, CMO (Change Management Office), Administration & Communications, Day-2 Operations, and Deterministic CI.

Current holders for PMO Admin and CMO are recorded only in `docs/governance/AGENT-TEAM.md`. Process documents name those roles, not a vendor or a person.

No mapping may weaken required independent review or protected authority.

## Promotion-profile authority

Canonical executable promotion sequence:

```text
Sandbox -> Development -> Promotion Candidate -> Production -> Day-2 Operations
```

Model C documentation-only changes use the documentation gate profile and do not claim executable Promotion Candidate qualification.

Delivery policy: `docs/governance/DELIVERY-AND-RELEASE.md`.

## Protected boundaries

Nothing in queue or role precedence bypasses:

- Product Authority decisions;
- rights/legal/privacy;
- security/authentication/authorization;
- credentials/secrets;
- cost approval;
- destructive actions;
- required independent review;
- Production Go/approval;
- rollback/recovery controls.

## Lightweight correction

Any role may record `PROBLEM FOUND`. Route to the role that owns the controlling decision for `GUIDANCE` or `ADJUSTMENT`. Use `PLAN CHANGE REQUIRED` only for material change to Product outcome, architecture, acceptance criteria, dependencies, delivery model, Production boundary, or recovery strategy.

## Supersession

A document supersedes another only after correct placement, authority header, canonical ownership, non-conflict with higher authority, required review, and merge to the active branch.

This revision specifically supersedes constitutional wording that imposes one universal Active -> Pipeline -> Engineering -> Governance normal-work selection order on all agents. Role-specific work order now comes from `AGENT-TEAM.md`.

## Escalation

Escalate to Product Authority or the controlling role when:

- canonical documents make irreconcilable authority decisions;
- a protected Product/Production/legal/privacy/security/cost decision is unresolved;
- required independent review cannot be obtained;
- a mandatory promotion/profile boundary would be bypassed;
- a requested role transition lacks recorded Product Authority disposition.

Routine documentation reconciliation, metadata correction, and deterministic Administration cleanup are not escalation events.
