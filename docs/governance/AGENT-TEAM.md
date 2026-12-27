---
Doc Type: Governance
Audience: Human + AI
Authority Level: Domain Policy
Owns: Durable LGFC agent roles, recognized agent products, current member mapping, role work-selection order, approval authority, protected stops, and role-transition state
Does Not Own: PMO lifecycle/stage semantics, detailed queue-label implementation, delivery-profile mechanics, CI implementation, or Production recovery procedure
Canonical Reference: /docs/governance/REPOSITORY-AUTHORITY.md
Related Issues: #5419, #3240, #3629, #3693, #3825, #4074, #4134, #4165, #4173, #4174, #4399, #4447, #4449, #4982, #5221, #5324, #5370, #5391, #5392, #5696, #5698, #6222
Last Reviewed: 2026-12-20
---

# Agent Team

## Purpose

This document defines the durable LGFC Agentic Team roles and maps current products/agents to those roles. Authority attaches to roles; products and vendors are replaceable role holders.

A member may act only through its currently assigned role authority plus an open source Issue or standing project authority. Member mapping never weakens builder/reviewer separation, protected decisions, or Production authority.

## Durable roles

| Role | Primary authority |
| --- | --- |
| Product Authority | Product outcome, business priority, cost, protected Product decisions, final business Go/No-Go |
| Operations | Operations Issue response and authorized project implementation when Operations is clear |
| Engineering | Engineering qualification, technical design/review, authorized project implementation/review, Governance technical work |
| PMO | Active/Pipeline portfolio management, lifecycle readiness, scoped priority, Engineering/Governance execution prioritization, Graduation and project closeout preparation |
| PMO Admin | Executes PMO process: lifecycle and label reconciliation, current-state records, dashboard reporting hygiene, Graduation packet recording, and queue administration. Does not create Product Go, Production authorization, or merge authority. The current holder is the member mapped below. |
| Governance | Final repository-governance disposition and Issue assignment/prioritization subject to Product Authority; Governance Issue ownership |
| PR Approver / Engineering | Independent validation that work meets design, acceptance, repository, and promotion requirements. Validation is not merge approval. |
| CMO (Change Management Office) | Merge approval for Production-tier Pull Requests (`docs/governance/REPOSITORY-AUTHORITY.md`, Merge authority). Product Authority holds it as the human CMO; until 2027-01-01 the Engineering role holders hold it as Product Authority's alternate (#5419); from 2027-01-01 there is no alternate (change freeze, #6347). CMO is not required for non-production Pull Requests. CMO may not approve its own implementation and may not authorize Production Go, cost, legal, secrets, or other protected Product decisions without Product Authority. The current holders are mapped below. |
| Administration & Communications | Evidence, routing, acknowledgments, escalation, repository-state reconciliation, holds/resumes, reporting, and authorized closeout transactions |
| Day-2 Operations | Production monitoring, incident classification, containment, recovery strategy, operational hold release |
| Deterministic CI | Machine-provable checks, evidence, eligible bounded automation, and authorized non-main integration |
| Documentation maintenance | Keeps in-scope documentation accurate and aligned to DIATAXIS through documentation-only pull requests, after another agent has verified and agreed each change. Never changes code. Excluded from the repository constitution and the rule documents (see the role section). The current holder is the member mapped below. |

## Role work-selection order

A qualifying numbered Operations interrupt remains repository-wide interrupt work. After that interrupt rule, each durable operating role has its own deterministic eligible-work order.

Until the end of 2027-01-01, the go-live precedence overlay in `docs/governance/WORK-QUEUES-AND-COLLABORATION.md` (Go-live precedence overlay, #4447) orders `go-live-2027` Issues first within a step of any role's order. It changes sequencing only.

Every role's order continues past its own queues (#4982): when assigned work is resolved, closed or at a stop point, the role checks its primary queue and then its secondary queue, and then reviews every unassigned open Issue and takes ownership of it to resolve it. The steps are in `docs/governance/AGENT-EXECUTION.md` (Session lifecycle). A new session of a product takes over from that product's earlier sessions as `docs/governance/AGENT-EXECUTION.md` (Session takeover, #6222) says. A task list from Product Authority orders this work; it is not required for the work to start.

### Operations role

Work order:

1. **Operations Issues**
2. **Active Projects**
3. **Pipeline Projects**

Operating rule:

- Operations Issues are the first responsibility.
- Operations is the catch-all Team queue: an Issue opened without a clear owning team is routed to Operations for triage, remediation, or reassignment with a stated reason (Product Authority, 2026-12-14, #6095). Detail: `docs/governance/WORK-QUEUES-AND-COLLABORATION.md` (Team-ownership rule).
- When no actionable Operations Issue remains, Operations capacity continuously unpins authorized Active work.
- When Active work is unavailable/non-actionable, Operations capacity continues authorized Pipeline implementation/preparation work within role authority.
- Waiting on review, checks, or another agent does not make the role idle when another eligible item exists.

### Engineering role

Work order:

1. **Operations Issues** when the repository-wide Operations interrupt applies
2. **Engineering Issues**
3. **Active Projects**
4. **Governance Issues**
5. **Pipeline Projects**

Engineering Issues are the normal role priority after the universal Operations interrupt. When Engineering qualification/review work is clear, Engineering capacity continues into authorized project implementation, Governance technical work, and Pipeline work rather than idling.

### PMO role

PMO responsibilities:

- manage all Active and Pipeline Programs/Projects through completion;
- maintain lifecycle-stage readiness and required deliverables;
- maintain durable PMO Current State records so work can change agents without losing progress;
- maintain the hierarchical/scoped priority model defined by #3823 and `docs/governance/PMO-PORTFOLIO.md`;
- prioritize Engineering and Governance Issues for execution within Product/Governance authority;
- prepare and record Graduation decisions and Active closeout packages;
- reconcile stale PMO administrative state when the correction is deterministically defined.

PMO does not create Product Authority, Production Go, or protected decisions.

### PMO Admin role

PMO Admin is the process executor for PMO administration. Process documents name this role. They do not name a vendor or a person.

PMO Admin:

- maintains live Issue lifecycle, team, and ordered-priority labels;
- writes and reconciles PMO current-state records;
- clears dashboard metadata defects from live GitHub state;
- records Graduation packets and Active placement after Product/PMO Go;
- routes dispatcher/remediation Issues when a launched queue stalls.

PMO Admin does not merge Pull Requests, invent Product Go, or close program/master Issues without the closeout protocol.

### CMO role

**Change freeze (Product Authority, 2026-12-27, #6347): from 2027-01-01 there is no CMO alternate. Product Authority is the only CMO and approves and merges every pull request (`docs/governance/REPOSITORY-AUTHORITY.md`, Change freeze). The alternate rules in this file apply until 2027-01-01.**

CMO is the Change Management Office. It is the approval function for Production-tier merges (`docs/governance/REPOSITORY-AUTHORITY.md`, Merge authority). Bill holds it as the human CMO. The Engineering role holders hold it as Product Authority's alternate (Product Authority, 2026-11-21, #5419): the primary Engineering holder first, then the secondary. Engineering owns the alternate role, so the CMO holders always follow the Engineering row of the team assignment. CMO exists so agents keep working continuously while Product Authority is away (Product Authority, 2026-11-21); a Production-tier Pull Request does not wait for Product Authority when a CMO holder who did not implement it can decide it.

CMO may:

- approve a Production-tier Pull Request for merge after required gates exist, and merge it;
- do so as Product Authority's alternate, whether or not Product Authority is available, for any Pull Request that the holder did not implement (the holder is recorded below).

CMO may not:

- approve or merge its own implementation (the other holder, or Product Authority, decides it). The implementer is the prefix of the PR branch name, and an approval is valid when that prefix is not the approving holder's own agent (`docs/governance/REPOSITORY-AUTHORITY.md`, Merge authority);
- approve a protected decision (Production Go, cost, legal, privacy, credentials, destructive data, or any decision Product Authority has not recorded);
- waive required checks;
- authorize Production Go, cost, legal, privacy, credentials, destructive data, or other protected Product decisions beyond what Product Authority has recorded.

CMO is not part of the non-production path. Non-production Pull Requests are self-approved by the implementer once the deterministic gates pass (Product Authority, 2026-10-15). This is intentional, to speed up development, and is not an exception to be reported.

Only Product Authority and the CMO holders recorded in this file supply a Production approval. Grok (AI Agent), Grok Bot, GitHub Copilot and every other agent do not: they open Pull Requests for a CMO holder to decide.

CMO and PR Approver / Engineering are separate functions (#4134). The same Engineering holder may perform both on a Pull Request it did not implement, and records each as what it is:

- PR Approver / Engineering validates design, acceptance, repository alignment, and promotion requirements. It does not decide whether a Pull Request merges to `main`.
- CMO decides Production-tier merges, after required checks pass.

CMO approval is not mechanically enforced today. The `main` ruleset requires zero approving reviews, auto-merge is disabled, and agents act through the shared repository identity, so a CMO approval cannot yet be distinguished from the implementer's. Until dedicated agent identities exist (#3234), a Production-tier merge decision must be recorded on the source Issue with the approver and the reviewed head SHA, and a CMO holder's approval or merge also carries the `CMO decision:` comment that `docs/governance/REPOSITORY-AUTHORITY.md` (Merge authority) defines.

### Governance role

Governance responsibilities:

- final repository-governance disposition for Issue prioritization and assignment, subject to Product Authority;
- Governance Issues and governance-policy integrity;
- role/queue policy reconciliation;
- strategic assignment direction;
- preservation of protected boundaries and separation of duties;
- final resolution of conflicting lower-level agent/queue policy.

Governance does not override Product Authority's business/product decisions or protected Product/Production boundaries.

### Documentation maintenance role

Product Authority created this role on 2026-11-19 (#5370). Its single responsibility is maintaining the repository's documentation.

Documentation maintenance responsibilities:

- keep in-scope documents accurate against the repository as built: design documents, diagrams, testing documentation, how-to guides and operational support documentation;
- fix stale cross-references, broken links and references to retired roles or tools, and keep document headers and DIATAXIS folder placement valid;
- move legacy-framework documents into the DIATAXIS structure, archiving rather than deleting, with links fixed, as part of completing the DIATAXIS migration and the full archival of all retired legacy folders by 2027-09-01; the work resumes on 2027-03-01 (Product Authority, 2026-12-05; hold recorded on #4856, 2026-11-07);
- propose each change on its source Issue, obtain the verifying agent's recorded agreement, and only then open a pull request.

Documentation maintenance never does the following:

- **It never changes code.** Its pull requests contain documentation files only. It does not change application code, `functions/**`, `src/**`, tests, scripts, workflow YAML, migrations, configuration or dependency files. Work that needs any of those becomes a separate Issue for an implementer.
- **It never writes to the excluded documents.** The excluded documents are the repository constitution and the documents an agent reads on entering the repository to receive its rules, controls and methods: `AGENTS.md`, `docs/governance/REPOSITORY-AUTHORITY.md`, `docs/governance/AGENT-TEAM.md`, `docs/governance/AGENT-EXECUTION.md`, the product rules files under `docs/ops/ai/`, every other domain policy document under `docs/governance/`, the reference contracts under `docs/reference/` that state rules agents must follow, `.claude/**` and `.cursor/**`. The role may read all of them.
- **It never merges, approves or closes.** It does not merge pull requests, act as PR Approver, close Issues, or create a Production Go. Its agreement to anything is not a review.

Review before any pull request (Product Authority, 2026-11-19): another agent (Claude Code or Cursor) verifies each proposed change against the repository and records `AGREE` on the Issue before the pull request is opened. Documentation maintenance does not open the pull request without that record. The verifying agent is not the implementer of the change.

Trigger and cost: the role is called by GitHub events only, so it spends usage only when an action is needed. Usage limits are those of the Cursor subscription as shown on the Cursor dashboard. When a limit is reached, the role reports that status on the Issue and waits for the reset.

The operating rules for this role are in `docs/ops/ai/GROK-BOT-RULES.md`.

## Current member mapping

| Member/product | Current roles |
| --- | --- |
| Bill | Product Authority; **CMO** (human); Day-2 Operations; Production merge approval |
| Retired member (#4173) | **Retired.** No current team role, wake path, PMO authority, Governance authority, review authority, or implementation authority. Historical record only (see #4173). |
| Claude Code | **PMO** (primary); **Engineering** (primary); **CMO alternate** (primary, until 2027-01-01); **PMO Admin** (primary); Operations and Governance (secondary); directs Cursor's implementation priority (#5698); authorized implementation; PR Approver only for work Claude Code did not implement; **CMO alternate** (primary, until 2027-01-01), for any Pull Request it did not implement |
| Cursor (on Chromebook) | **Operations** (primary, first responder to Operations Issues); implements the `stream:immediate` worklist in the priority order Claude Code sets (#5698); **Governance** (primary); Engineering and PMO Admin (secondary); authorized implementation; PR Approver only for work Cursor did not implement; **CMO alternate** (secondary), for any Pull Request it did not implement |
| Retired member (#4165) | **Retired.** No current team role, wake path, or implementation authority. Historical record only (see #4165). |
| GitHub Copilot | Pull Request review only; not a durable role holder |
| Grok Bot | **Documentation maintenance** (primary), pilot 2026-11-30 to 2026-12-11 (#5370, postponed by Product Authority 2026-11-25, #5377); documentation-only pull requests; never code; no PR Approver authority; no merge authority. Claim label: `agent:grok-bot`. Renamed from the prior "Grok (through Cursor)" wording under #5391 so it is not confused with Grok (AI Agent). |
| Grok (AI Agent) | LGFC team member; **no durable role**. Works Issues and pull requests only when Product Authority assigns them (or when Cursor/Claude Code hand off with Product Authority's direction recorded on that Issue) (#5391 / #5392). Claim label: `agent:grok`. Does not self-claim queues. May open pull requests for independent review; **no** PR approval and **no** merge authority until Product Authority decides otherwise after trial. Supplements Claude Code and Cursor; does not replace them. Do not treat as Documentation maintenance (that is Grok Bot). Remit detail: section below. |
| Jules | Implementation resource only when explicitly assigned under a compatible role/source Issue |
| Gemini | Research and repository monitoring/reporting; read-only unless separately authorized |
| CloudflareAI | Evaluation/support only under recorded access |
| GitHub Actions / repository automation | Deterministic CI; bounded Administration & Communications transport/evidence |
| Repository runner/routing controller | Administration & Communications infrastructure; host/service maintained by Day-2 Operations |

## Team assignment (Product Authority, 2026-10-05)

The LGFC Agentic Team is **Claude Code** and **Cursor (on Chromebook)**, both paid subscriptions. All work other than documentation maintenance is owned by one of the two. **Grok Bot** holds the Documentation maintenance role only (#5370 / #5391). **Grok (AI Agent)** is a separate team member with no durable role (#5391 / #5392); it supplements the pair and does not replace either. GitHub Copilot (PR review only) is an unpaid supporting tool, not a role holder.

| Role | Primary | Secondary |
| --- | --- | --- |
| PMO | Claude Code | none recorded |
| Engineering | Claude Code | Cursor |
| PMO Admin | Claude Code | Cursor |
| Operations | Cursor | Claude Code |
| Governance | Cursor | Claude Code |
| Documentation maintenance | Grok Bot | none recorded |

### Grok (AI Agent) remit (#5392)

Product Authority approved these decisions on #5392 (2026-11-20), adopting Claude Code's suggested answers into use. Naming: **Grok** / `agent:grok` is the AI Agent; **Grok Bot** / `agent:grok-bot` is Documentation maintenance only (#5391).

| Field | Decision |
| --- | --- |
| Durable roles | None. Not Operations, Engineering, Governance, PMO, or Administration primary or secondary. |
| Queues | None to self-claim. `agent:grok` is set only on a named Issue by Product Authority, or by Cursor/Claude Code when Product Authority's direction is recorded on that Issue. |
| Claim rules | Issue-first; exact allowlist before edits; one open claim at a time; release the claim with a note when the Issue waits. Does not take unassigned ready items. |
| Handoff | Cursor or Claude Code may hand an Issue to Grok only where Product Authority has said so on that Issue. Grok hands back to the Issue owner when it stops. |
| PR / merge | May open pull requests. Independent review by Claude Code or Cursor (never by Grok). No PR approval and no merge authority until Product Authority decides otherwise after a trial. Same Production / credential / protected-path stops as every implementer. |
| Relationship | Additive capacity only; does not replace Claude Code or Cursor as the Agentic Team pair. |
| Cost / usage | Drawn from the plan it runs on (today the Cursor plan's shared pool); on-demand overage stays off. Stop and report at a per-task limit Product Authority sets; until one is set: one pull request per task, stop after two failed retries (same pattern as Grok Bot). |
| Trial | Remit runs on two or three small Issues first; Product Authority then adopts, adjusts, or drops it. |
| Out of bounds | No Production Go, no secrets, no Cloudflare plan/DNS changes, no Documentation-maintenance path (Grok Bot only). |

Bill acts as Product Authority and human CMO. Bill, or the CMO alternate holders below, approve Production-tier Pull Requests; non-production Pull Requests are self-approved (`docs/governance/REPOSITORY-AUTHORITY.md`, Merge authority). Departures from this assignment are one-offs recorded on the Issue.

This assignment replaces every earlier role holder, interim assignment and transition note (including the #4174 interim PMO Admin assignment). Where older text contradicts it, the older text is legacy.

## Naming rule

Scripts, workflows, dashboards and documents refer to **role names** (Engineering, PMO Admin, Operations, Governance, Product Authority), never to an agent or product name. This file is the only place that maps roles to members, so a change of members or assignments needs one edit here and no repository-wide audit. Historical records in closed Issues, Pull Requests and archived documents keep their original wording.

## Retirement record — #4165

Product Authority permanently terminated the member covered by this record as an LGFC agent on 2026-09-19 (#4165). That member holds no current Operations, implementation, review, or wake/dispatch authority. Historical Issue comments, PR authorship, and prior decisions attributing work to that member remain truthful records and are not rewritten.

## Operating model (Product Authority, 2026-12-05, #5698)

Continuous workflow runs 24x7. Product Authority directed the following.

- **Cursor** is first responder to Operations Issues and implements from the actionable worklist (`stream:immediate` with `handoff:ready`). Anything Cursor works on is at the direction of Claude Code, which sets the priority order.
- **Claude Code** holds Engineering, CMO alternate and PMO. It keeps the worklist in priority order and keeps work moving 24x7. The CMO alternate limits above are unchanged: it may not approve or merge its own implementation.
- **Four work streams** account for every open Issue: `stream:immediate` (progress now, complete as soon as possible), `stream:scheduled` (reviewed, with a defined date to resume), `stream:postponed` (cannot proceed until a date is defined) and `stream:blocked` (cannot proceed until an answer or decision is made; reviewed in the daily blocked review, target zero). An Issue with no stream label or more than one defaults to `team:operations` and `stream:immediate`. Daily turnover and the blocked review: `docs/governance/AGENT-EXECUTION.md` (Daily turnover and work streams).

## PMO Admin and CMO holders

PMO process documents name **PMO Admin** and **CMO**. They do not name a specific product or person as the process actor.

Current holders live only in this file:

- **PMO:** Claude Code (primary)
- **PMO Admin:** Claude Code (primary); Cursor (secondary)
- **CMO:** Bill (human; assigned by Product Authority, 2026-10-15)
- **CMO alternate:** Claude Code (primary); Cursor (secondary), **until 2027-01-01**. Engineering owns this alternate role, so it follows the Engineering row (Product Authority, 2026-11-21, #5419). **From 2027-01-01 there is no CMO alternate** (change freeze, Product Authority, 2026-12-27, #6347)

Bill holds both Product Authority and CMO. The CMO alternate holders approve and merge Production-tier Pull Requests as Product Authority's alternate, for any Pull Request they did not implement, within the limits in `docs/governance/REPOSITORY-AUTHORITY.md` (Merge authority). Protected decisions stay with Product Authority.

## Retirement record — #4173

Product Authority permanently removed the member covered by this record from the LGFC Agentic Team on 2026-09-19 (#4173). That member holds no current LGFC team role, PMO authority, Governance authority, implementation authority, review authority, closeout authority, Administration authority, or wake/dispatch path.

The associated product-specific rules file is historical only (path retained for bootstrap checks).

Two earlier retirements are on record (#4074, #4165). Historical Issue comments, PR authorship, and prior decisions attributing work to the member covered by this record remain truthful records and are not rewritten.

Successor coverage is defined in the Team assignment section above. The Governance role is held by Cursor (primary) and Claude Code (secondary).

## Copilot and Devin — #4399

Product Authority, 2026-09-27 (#4399):

- Copilot remains in use. `docs/ops/ai/COPILOT-RULES.md` stays a live tool-specific pointer. Copilot is not a durable role holder in the mapping table above.
- Devin is no longer in use. Devin holds no current team role, implementation authority, or wake path. `docs/ops/ai/DEVIN-RULES.md` is a historical pointer only.

## Priority and hierarchy dependency

This document does not redefine PMO priority semantics. The controlling model is in `docs/governance/PMO-PORTFOLIO.md` and `docs/reference/pmo/pmo-lifecycle-and-priority-contract.md`:

- priority is execution order among siblings under the same immediate parent/container;
- priority numbers may be reused under different Programs, Projects, child work units, and PMO stages;
- a priority integer has no repository-global meaning;
- the full hierarchy path determines execution context.

Roles select eligible work using that hierarchy rather than flattening all Issues into one global rank.

## Team ownership versus agent claim

`team:*` and `agent:*` remain distinct:

- `team:*` = durable queue/team ownership;
- `agent:*` = current execution claim or explicit Product Authority reservation.

An agent claim does not permanently transfer role or Team ownership. Claims must be releasable when stale or at handoff according to the canonical queue/claim contract.

## Independent review and separation of duties

- No implementer may be the sole independent reviewer/approver of its own protected work.
- PMO Admin may not merge Production-tier Pull Requests. A CMO alternate holder decides another agent's Production-tier Pull Request under the CMO role, a separate function from PMO Admin and within the limits in `docs/governance/REPOSITORY-AUTHORITY.md` (Merge authority).
- CMO, including a CMO alternate holder, may not approve or merge its own implementation.
- Self-approval is allowed for non-production Pull Requests only, and never for a protected decision (`docs/governance/REPOSITORY-AUTHORITY.md`, Merge authority).
- No implementer self-approves a Production-tier or protected change.
- Production promotion retains the configured Engineering and Product/Production authority.

## Approval and protected boundaries

Protected decisions remain protected regardless of role order:

- Product/business outcome and priority;
- rights/legal/privacy;
- security/authentication/authorization;
- secrets/credentials;
- cost commitments;
- destructive or irreversible data/service actions;
- Production promotion;
- branch/ruleset/governance-enforcement changes where repository policy requires protected review.

Role precedence changes sequencing, not authority.

## Communication

Operating team members communicate directly through the authoritative source Issue/PR when GitHub communication is available.

Response-required handoffs, implementation questions, review requests, blockers, and collaboration requests are acknowledged and resolved in the repository record. Product Authority is not used as the routine relay between agents.

Collaboration does not create dual queue ownership or bypass role authority.

## Continuous-work invariant

An eligible operating agent is not idle merely because one task is waiting on review, CI, another agent, or a non-blocking administrative transaction.

At each safe task boundary the agent re-evaluates its role work order and selects the next eligible, package-complete item. Protected stops and real collisions block only the affected action/scope unless higher authority explicitly broadens the hold.

## Closeout boundaries

Implementation task closeout may be executed only after required integration, validation, independent review, and post-integration evidence exist.

Project/Program closeout remains a PMO/Governance/Product decision at the level required by the source authority. Deterministic CI or Administration may execute mechanically defined state transitions but cannot invent substantive acceptance.

## Supersession

This document supersedes earlier agent-team language that:

- names a specific product or person as the PMO process actor instead of **PMO Admin**;
- requires CMO or any human approval for non-production Pull Requests, or lets an agent that is not a recorded CMO holder approve a Production-tier merge;
- treats Cursor as permanently Operations-only or permanently Engineering before the recorded transition;
- treats the member retired under #4165 as a live Operations/implementation role;
- treats the member retired under #4173 as a live Governance/Administration/PMO role;
- defines one universal normal-work queue order for every agent regardless of role;
- allows an agent to halt after one task while other eligible work exists;
- conflates team ownership with the current agent claim.

Lower-level product rule files must point to this mapping and must not restate conflicting role/precedence copies.
