---
Doc Type: Governance
Audience: Human + AI
Authority Level: Domain Policy
Owns: Repository work-queue classification, queue ownership, team/agent claim semantics, queue-state transitions, Operations interrupt behavior, role-work-selection integration, Project Graduation routing, and universal collaboration
Does Not Own: Product outcome, final Product priority decisions, PMO lifecycle/stage deliverables, implementation methods, recovery strategy, PR approval decisions, or Production authorization
Canonical Reference: /docs/governance/REPOSITORY-AUTHORITY.md
Related Issues: #3134, #3145, #3240, #3629, #3825, #4447, #4818, #4982, #5329, #5421, #5423, #5029
Last Reviewed: 2026-12-02
---

# Work Queues and Collaboration

## Purpose

This document defines durable queue classification, Team ownership, claim lifecycle, Operations interrupt behavior, and collaboration. It consumes role-specific work-selection order from `docs/governance/AGENT-TEAM.md` and PMO hierarchy/priority from `docs/governance/PMO-PORTFOLIO.md`.

## Durable work queues

The repository recognizes:

- **Operations** — accepted Production/repository capability failed, degraded, became unsafe, or stopped meeting its accepted standard.
- **PMO Active** — graduated Programs/Projects being implemented, validated, promoted, deployed, accepted, and closed.
- **PMO Pipeline** — Programs/Projects being designed, proven, documented, packaged, and prepared for Graduation.
- **Engineering** — qualification, technical design/review, and Engineering-owned issue work.
- **Governance** — governance, standards, authority integrity, documentation-policy stewardship, role/queue reconciliation, and governance audits.

A source Issue belongs to at most one durable Team queue at a time.

## Operations interrupt

A qualifying actionable numbered Operations Issue has repository-wide interrupt precedence.

Rules:

1. It receives the next capacity required for remediation.
2. In-flight work stops only at the nearest safe checkpoint.
3. Protected authority, source scope, required validation, independent review, rollback, and Production controls remain intact.
4. Monitoring/Hold states are non-actionable and do not remain falsely interrupting.
5. When the interrupt clears, each agent returns to its own role-specific work order.

## Role-specific normal work selection

After the Operations interrupt rule, there is no one-size-fits-all queue order.

Canonical role order from `AGENT-TEAM.md`:

### Operations role

1. Operations Issues
2. Active Projects
3. Pipeline Projects

### Engineering role

1. Operations interrupt when applicable
2. Engineering Issues
3. Active Projects
4. Governance Issues
5. Pipeline Projects

### PMO role

PMO continuously manages Active and Pipeline portfolio work, lifecycle readiness, hierarchical/scoped priority, Engineering/Governance execution prioritization, Graduation, and closeout under recorded authority.

### Governance role

Governance owns governance disposition, Governance Issues, assignment/prioritization policy subject to Product Authority, and resolution of lower-level role/queue conflicts.

These role orders supersede former per-product queue lists and the former universal Active -> Pipeline -> Engineering -> Governance normal-work order.

## Exclusive Team ownership

Typical durable Team labels:

```text
team:operations
team:pmo
team:engineering
team:governance
```

An Issue must not carry multiple Team ownership labels simultaneously unless a separately approved migration procedure temporarily requires evidence-only coexistence; such a state is not executable until reconciled.

Collaboration adds participants but does not create dual Team ownership.

### Team-ownership rule (Product Authority, 2026-12-14)

Product Authority recorded this rule on 2026-12-14 (#6095):

1. Every Issue is owned by exactly one team from the moment it is opened: Operations, Engineering, Governance, or PMO. There is no "Other" category.
2. "Unassigned" means no specific agent holds the Issue (`agent:*`); it never means no team. That is expected over time.
3. The catch-all team is **Operations**. An Issue opened without a clear owner goes to the Operations queue (`team:operations`).
4. Operations triages it and either remediates it or reassigns it to a more appropriate team, **stating the reason for the reassignment** on the Issue.
5. Reassigning is a normal action: change the one `team:*` label and record the reason. The receiving team is then responsible for resolving the Issue.

Automation that fills a missing `team:*` (and the default `stream:immediate` when a stream is missing) is defined under #6096. Filling labels does not replace triage.

**Triage marker (Product Authority, 2026-12-15, #6095).** The dedicated triage state label is `needs-triage`. An open `team:operations` Issue that still awaits Operations triage carries `needs-triage`. It is a state label, like `ops:monitoring` and `ops:hold`: it is neither "mislabeled" nor an Operations interrupt. Operations removes `needs-triage` when it triages the Issue, by either remediating it (assign `ops:priority:1` to `ops:priority:4`, or `ops:monitoring` / `ops:hold`) or reassigning it to another team with a stated reason.

A qualifying Operations interrupt remains an open `team:operations` Issue with `ops:priority:1` to `ops:priority:4` (`docs/governance/AGENT-EXECUTION.md`, Queue order). A `team:operations` Issue with none of `needs-triage`, `ops:priority:*`, `ops:monitoring` or `ops:hold` is mislabeled: report it once and do not treat it as an interrupt. Automation that adds `team:operations` to an Issue with no team also adds `needs-triage` (#6096 follow-up).

## Team ownership versus agent claim

`team:*` and `agent:*` are orthogonal:

- `team:*` = durable queue ownership;
- `agent:*` = active execution claim or explicit Product Authority reservation.

Claim lifecycle:

1. ordinary new Team Issues are not permanently preassigned by default;
2. an eligible agent selects work according to role order, hierarchy, dependencies, collision state, and authority;
3. before starting, the agent records its claim;
4. other agents do not independently start the same Issue while the claim is valid;
5. at handoff/review wait, release the claim unless remediation/post-merge duties require it;
6. stale claims are reconciled so work can continue;
7. Team ownership persists until completion or formal transfer.

A Product Authority reserved assignment may keep an `agent:*` reservation until the reserved agent starts or authority releases it.

An eligible Issue in the agent's role order that has durable `team:*` ownership, no valid `agent:*` claim, and no explicit Product Authority reservation is an invitation to claim. Absence of `agent:*` is not a reason to idle or to wait for a Product Authority relay. The claim is still recorded before work starts. The lifecycle above (#3240) is unchanged: one valid claim blocks a second independent start.

## Priority semantics

PMO priority semantics are not defined by this file. Controlling PMO rule:

**Priority is execution order among siblings under the same immediate parent/container. Numbering restarts and may be reused under different Programs, Projects, child work units, and applicable PMO stages.**

See:

- `docs/governance/PMO-PORTFOLIO.md`
- `docs/reference/pmo/pmo-lifecycle-and-priority-contract.md`

Operations, Engineering, and Governance may use their own approved queue-order metadata, but no priority namespace may be interpreted as a repository-global rank unless its owning contract explicitly says so.

### Go-live precedence overlay (#4447)

Product Authority decision, 2026-10-27 (#4447). This is a precedence rule for the 2027 go-live, not a repository-global rank. It does not change the hierarchical priority rule above, and no priority number gains a repository-wide meaning.

Until the end of 2027-01-01, unless Product Authority ends or extends it earlier:

- When two Issues are both eligible in the same step of an agent's role work order (`docs/governance/AGENT-TEAM.md`, Role work-selection order), the one labelled `go-live-2027` is taken first.
- The order among Issues that both carry the label, or both lack it, is unchanged: sibling priority under the same parent.
- The overlay changes sequencing only. It never overrides the Operations interrupt, a protected stop or Product Authority decision, a hold or blocked state, an unmet dependency, a valid claim, separation of duties, or the package-complete requirement.
- Product Authority, or PMO Admin on Product Authority's direction, applies and removes the label. The go-live set is the Issues under #4414.
- The overlay lapses after 2027-01-01 without a further edit to this file. An extension, for example for the fundraiser period, is a Product Authority decision recorded on #4447.

## Queue-state labels (#4982)

These labels say whether an Issue can be worked now and, if not, what it waits on. They sit beside `team:*` (the queue) and `agent:*` (the claim). Each Issue carries at most one of them.

| Label | Meaning | Effect |
| --- | --- | --- |
| `status:ready` | Package-complete: source Issue, acceptance criteria, exact allowlist, role authority and an explicit Go are recorded, and no dependency is open | With an `agent:*` claim it is an assignment. Without one it is an invitation to claim in role order |
| `wait:product` | Only a Product Authority decision or input is missing, and the Issue names it | The agent does not ask again. The Issue is listed for Product Authority to decide |
| `wait:review` | A pull request is open and waiting on review | The claim is released so the agent starts its next item |
| `wait:dependency` | Blocked by a named Issue | Not eligible until that Issue closes |

`handoff:ready` means **ready to start work** (Product Authority, 2026-12-02, #5029). Agents created the label so an Issue can be completed before any agent takes ownership and begins. It is a routing signal that wakes the Cursor runner. It is not a Go, not an assignment on its own, and not a waiting state: an Issue with `agent:<product>`, `status:ready` and `handoff:ready` is work to start, not an item to skip. This is the only definition of the label; `AGENTS.md`, `docs/governance/AGENT-EXECUTION.md` and `docs/governance/standards/CURSOR-RUNTIME-ROUTING.md` point here.

**Issues that take more than one pull request.** The post-merge closeout closes a source Issue after a merged pull request unless the Issue is titled PROJECT or PROGRAM, or the pull request body keeps it open. A pull request that does part of a larger Issue carries a line `POST-MERGE ISSUE DISPOSITION: keep #<Issue> open until <what remains>.` and the Issue carries `status:active` while work continues. Without that line the Issue closes after the first merge and drops out of the ready queue.

**Claim hygiene.** An agent holds `agent:*` only while it works the Issue or has its pull request open. It releases the claim when the Issue is on hold, parked, or waiting on a decision, a review or another agent, and leaves a note naming what it waits on. A reserved claim set by Product Authority is released only by Product Authority. A stale claim set by someone else is reported, not removed.

## PMO lifecycle ownership

Pipeline detailed lifecycle and six dashboard maturity bands are owned by PMO policy, not duplicated here.

Pipeline work is not Active merely because Sandbox or Development evidence exists. Only explicit Project Graduation moves a Project to Active.

## Project Graduation routing

Graduation requires the package defined in `PMO-PORTFOLIO.md`, including complete Launch Packet, truthful Graduation Candidate stage, PMO review, explicit Go, Active hierarchy placement, implementation owner, first executable action, and protected authority evidence.

At Graduation:

- Pipeline representation is removed/reconciled;
- Active representation is established;
- durable child graph and dependencies are preserved;
- scoped priority is interpreted in the new Active hierarchy context.

## Child-task execution

Project/Program hierarchy selects child execution. Children may have priorities local to their immediate parent.

A child priority must never be treated as repository-global or automatically inherited from the parent Program/Project priority.

Eligible agents self-claim package-complete child work under standing parent authority when predecessor/dependency/protected-stop conditions permit.

Routine PMO redispatch is not required between already-authorized children.

## Dependency and stop taxonomy

| Class | Effect |
| --- | --- |
| Advisory prerequisite | Context/order guidance only; collision-safe work may continue |
| Ordered predecessor | Successor waits for deterministic predecessor completion where that edge is substantive |
| Real collision | Blocks only the colliding action/scope |
| Protected stop | Blocks the unsafe/protected action until required authority/evidence exists |

Ordinary dependencies are not queue-wide HOLD/BLOCKED states. Split bounded increments when only one action is gated.

Preferred PMO sequence is advisory. An enforceable stop is an evidence-backed `HOLD` under `docs/governance/PMO-PORTFOLIO.md` (#3134). Generic `BLOCKED` / `waiting on PMO` language without that contract is invalid. Disputed risk uses `RISK IDENTIFIED` and a recorded decision (`HOLD` | `MITIGATE AND CONTINUE` | `BOUNDED EXCEPTION` | `RESEQUENCE`); it does not silently freeze the queue.

## Continuous-work invariant

An agent is not idle merely because its current task is waiting on review, checks, another agent, or non-blocking Administration work.

At every safe task boundary the agent:

1. re-evaluates the role-specific work order;
2. filters for package-complete, dependency-safe, authority-eligible work;
3. selects the next executable item;
4. preserves waiting items for later gate/review/post-merge follow-through.

This applies to every live role holder according to the mapping in `docs/governance/AGENT-TEAM.md`. Retired members (#4074, #4165, #4173) are not live role holders.

## Universal collaboration

Any source-Issue owner may request bounded collaboration on the same authoritative Issue.

Collaboration:

- does not create a second source Issue merely for communication;
- does not transfer Team ownership by itself;
- does not change priority scope;
- does not grant implementation/approval/Production authority the collaborator does not already hold;
- must be recorded through repository communication when available.

Canonical event pattern:

```text
COLLABORATION REQUEST
COLLABORATION ACKNOWLEDGED
COLLABORATION RESPONSE
COLLABORATION COMPLETE
```

Product Authority should not be used as the routine relay when direct repository communication is available.

### Pull-request review call-out (Product Authority, 2026-11-21)

Open pull requests must not queue up, and an agent must not sit idle waiting on a review. The collaboration lifecycle is the way each agent tells the other a PR needs a reviewer.

1. **Post on open.** The implementing agent posts a `COLLABORATION REQUEST` for formal review on the source Issue in the same pass in which it opens a ready PR. The request names the PR, the head SHA, the reviewer and what to check.
2. **Reviewer.** The other Engineering role holder, who is also the CMO alternate (`docs/governance/AGENT-TEAM.md`): each reviews the other's PRs. A PR from any other agent goes to either holder. The implementer never reviews its own PR. All agents post as the same GitHub account, so the implementing agent is the prefix of the branch name, `<agent>/<issue>-<task>` (`docs/governance/DELIVERY-AND-RELEASE.md`, Branch names and the implementing agent).
3. **Answer in the next pass.** The reviewer answers with a GitHub-native review and a `COLLABORATION RESPONSE`, in its next continuous-run pass and at the latest within two hours.
4. **Chase once.** If a PR still has no review after that, the implementer posts one reminder call-out on the Issue and continues its own queue. A second silence is raised to Product Authority once on the Issue, not by repeated pings.
5. **Idle check.** Before an agent reports an empty queue, it checks for open PRs waiting on its review and for call-outs addressed to it.
6. **Waiting on Product Authority only.** A PR that only Product Authority can decide (a protected decision) is marked once on its Issue, and the run continues.

The call-out is a pointer and grants nothing. Who may approve or merge is decided only by `docs/governance/REPOSITORY-AUTHORITY.md` (Merge authority), and a review of a protected decision never replaces Product Authority.

### Joint recommendation when Product Authority is unavailable (Product Authority, 2026-11-17)

When a source-Issue owner needs a recommendation or approval that would otherwise go to Product Authority and Product Authority is unavailable, the owner asks the other agent through the lifecycle above. If both agents give the same recommendation, it is recorded on the source Issue and followed. A dissent, or no response, leaves the Issue in `wait:product`.

Limits:

- "Unavailable" means Product Authority has not answered on the Issue or in the session. If Product Authority is reachable, the owner asks instead.
- Agreement of two agents is a recommendation. It is not an explicit Go and does not replace one for a Production write (D1, Worker, binding, DNS, route), a credential or secret, a cost commitment, a privacy or legal decision, a destructive action, a Production-tier merge or Project Graduation.
- An implementer's own agreement never counts as the independent review of its own work.
- Each agent forms its own recommendation from the Issue and the repository before reading the other's.

## Governance and PMO interaction

PMO may prioritize Engineering/Governance work for execution as part of portfolio management. Governance retains final repository-governance disposition and assignment authority subject to Product Authority.

When those two functions disagree on a governance matter, Governance disposition controls unless Product Authority records another decision.

## Separation of duties

Queue or role selection never authorizes self-approval. Builders cannot supply the sole independent review for their own protected work. Model C constitutional/domain-policy changes require independent review before merge.

## Supersession

This policy supersedes earlier language that:

- assigns one universal normal-work order to every agent;
- hard-codes any agent or product-specific queue order inside the queue policy (queue policy names roles only);
- treats child priorities as prohibited merely because they are not team-global priorities;
- treats PMO priority integers as repository-global ranks;
- lets an agent halt after packaging one task while other eligible work exists.

Product-specific files must point to `AGENT-TEAM.md` rather than restating a competing role/queue model.
