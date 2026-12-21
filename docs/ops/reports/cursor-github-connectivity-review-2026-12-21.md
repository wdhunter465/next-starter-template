---
Doc Type: Operations Report
Audience: Human + AI
Authority Level: Informational
Owns: The research review of Cursor Local to GitHub connectivity and wake options for #5451, dated 2026-12-21, with a fit assessment against the current LGFC design
Does Not Own: The wake design, runner contract, Cursor runtime routing, any adoption or experiment decision, or Product Authority disposition
Canonical Reference: /docs/reference/ci/repository-runner-contract.md
Related Issues: #5451, #3213, #4982, #5344, #5377, #5012, #5409
Last Reviewed: 2026-12-21
---

# Cursor to GitHub connectivity review, 2026-12-21

## Purpose and limits

This is the scheduled research checkpoint of #5451 (scheduled 2026-12-08; executed 2026-12-21 after Claude Code moved the Issue to `stream:immediate`). It asks the same question as #3213: what supported, zero-incremental-cost mechanism could give Cursor Local reliable, timely GitHub event awareness and wake, with less complexity or exposure than a self-hosted runner on a public repository.

Limits of this review:

- First-party pages requested from `cursor.com` and `modelcontextprotocol.io` were fetched on 2026-12-21. In this session those Cursor documentation URLs rendered under Grok Build / SpaceXSI branding. Capability statements below are taken from those fetched pages and from Cursor's public blog post of 2026-09-02. They are not a plan or purchase decision.
- GitHub Agentic Workflows facts come from the public `gh-aw` release notes and changelog.
- Live LGFC facts come from this host: wake status, the repository runner API, and recent `lgfc-cursor-dispatch` runs. No secret values were read or printed.
- No setting, workflow, label, runner registration, or credential was changed. Product Authority decides disposition.

## What LGFC runs today

Evidence from this host and the repository on 2026-12-21:

- In-session awareness is live. `lgfc-wake-ctl.sh status` reported `status=ok`, loop PID 26785, recorded session `bc-be125394-6bf8-5792-8677-0a1c3f641250`, halt absent.
- The self-hosted runner `lgfc-cursor-chromebook` was online and idle, label `lgfc-cursor`.
- Cold auto-start remains GitHub Actions `lgfc-cursor-dispatch`. Recent runs at 13:14–13:15Z completed as `skipped` while a live Cursor session was recorded. That matches the runtime contract: dispatch starts a new Agent only when no live Composer session exists; it does not inject into an open chat.
- #5409 is closed. The November `cli_binary_missing` runner failure is no longer the open blocker it was.
- #5344 is still open. The recorded weakness is still unattended continuous workflow, not missing Issue labels. The queue stays durable on GitHub.

The comparison question is unchanged: what could start or wake Cursor Local without a person starting the session, at zero incremental cost, without opening an inbound path on a public repository.

## Candidates

| Candidate | Event model | Cursor wake | GitHub coverage | Host offline | Security | Complexity | Support | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **A. Current: local poller, wake loop, and dispatch runner** | Polling of the label queue; dispatch when no session is live | Yes while a session or dispatch-started Agent runs | Whatever labels and queries cover | Queue is durable on GitHub; wake waits for the host | No inbound port; local scripts; public-repo runner stays observe/dispatch scoped | Loop, watchdog, poller, runner | LGFC-built | Zero added |
| **B. Cursor Automations on GitHub events** | Push from GitHub to Cursor's service | Starts a **cloud** agent by default, not Cursor Local | PR, push, comment, review, CI, workflow completion, and **Issue label changed** | Not host dependent | Fork PRs are refused except merged; Issue and comment text can carry prompt injection | None on LGFC's host | First-party | Cloud-agent usage on the plan; overage is billed |
| **C. Self-hosted machines (`agent worker start` / My Machines)** | Outbound HTTPS from the worker; Cursor sends tool calls | Automations can target self-hosted machines when that setting is on | As B | Worker must be online | Outbound HTTPS only; no inbound ports. Tool output and artifacts still leave the machine | One CLI worker process | First-party; docs updated 2026-12-09 | Machine is ours; model usage billed to the plan |
| **D. Cursor Agent SDK / account GitHub hooks** | Event hooks through the account connection | Programmatic start of a cloud or SDK agent | PR, issue, workflow | Not host dependent if hosted | Account connection | Needs code | First-party | Plan and pricing still not a local-wake contract |
| **E. GitHub Agentic Workflows** | GitHub Actions events | Runs an agent **inside Actions**; Cursor is an optional engine, not a Local wake | Repository events | Not host dependent | Sandbox, firewall, safe outputs; Cursor vendor egress is now opt-in (`cursor-vendor`) as of gh-aw v1.4.4/v1.4.5 | Workflow files | First-party GitHub; v1.4.8 on 2026-12-05 | Engine usage is a cost; public-repo Actions minutes are not the blocker |
| **F. MCP subscriptions** (`subscriptions/listen`, spec 2026-07-28) | Long-lived MCP notification stream | Only if a client acts on the stream | Tools, prompts, and resource updates; not GitHub Issue labels by itself | Needs a connected client | Opt-in filters | Needs a server that publishes repository events | Specification | None by itself |

### Notes on each

- **A** is still the only path that keeps LGFC implementation on Cursor Local by default (`docs/governance/standards/CURSOR-RUNTIME-ROUTING.md`). Dispatch covers cold start when the runner and CLI are healthy. The open gap is still #5344: continuous workflow while unattended.
- **B** gained a clearer GitHub **Issue label changed** trigger since November. That can see `agent:cursor` / `status:ready`, but the documented runtime is a Cloud Agent. LGFC still requires source-Issue authority for `Runtime: cloud` or `either`. Fork PR triggers remain blocked, which suits a public repository. Comment and Issue text remain a prompt-injection surface.
- **C** is more documented than in November: outbound-only workers, My Machines versus Enterprise pools, and an explicit note that automations on self-hosted machines use the environment's repositories. My Machines needs a personal login or user API key. Pools need an Enterprise plan and a service-account key. Whether LGFC's current plan can route a GitHub-triggered Automation onto the Chromebook was not live-tested. A personal worker on a public-repo host still executes Issue text as agent instructions.
- **D** remains a cloud/SDK start path, not a documented Cursor Local Composer wake.
- **E** can now name Cursor as an engine, but the agent still runs in GitHub Actions, not in the Local Composer session. Cursor vendor hosts are no longer in the default network allow list. That does not replace the Local wake loop.
- **F** still does not publish LGFC Issue-label events. No LGFC MCP server offers `subscriptions/listen` for the ready queue.

## Change since 2026-11-20

- #5409 closed: runner CLI discovery is no longer the open dispatch failure.
- Dispatch is observed skipping while a live session owns the wake loop, which is the intended split.
- Cursor Automations docs now list Issue label changed, Issue comment, CI completed, and workflow-run completion for GitHub.
- Self-hosted machine docs now state outbound-only connectivity, My Machines versus pools, and automation routing onto self-hosted workers.
- GitHub Agentic Workflows added a Cursor engine, then made Cursor vendor egress opt-in.
- #5344 is still open. No candidate has been adopted as a replacement for A.

## Security for the public repository

- Keep no inbound listener on the Chromebook. A, C, and the current runner already follow that.
- Do not point a public-repo Automation at Issue or comment bodies without a prompt-injection bound. Label-only triggers are narrower than comment triggers.
- Fork pull requests must stay untrusted. Automations already refuse most fork PR triggers.
- Self-hosted workers send file contents, terminal output, and artifacts to Cursor for inference. That is acceptable only under the existing Privacy Mode and secret rules.
- A GitHub Agentic Workflow that runs Cursor in Actions would put Cursor credentials in the repository's Actions secret store. That is a new secret surface, not a Local wake.

## Zero-incremental-cost constraint

- A stays zero added cost while the Chromebook, the existing Cursor plan, and GitHub public-repo Actions remain in place.
- B, C, and D consume Cloud Agent usage. They stay zero incremental only while usage stays inside the included pool and on-demand usage stays off.
- E's engine usage is a separate bill unless the engine is unpaid, which Cursor is not.
- No candidate is free if it starts extra Cloud Agent runs for every label change.

## Fit assessment

- No candidate is clearly better than A on its own. B and D wake cloud agents. C is closer to "event, then our machine" but is unproven on this plan and still a Cloud Agent loop. E and F do not wake Cursor Local.
- The recorded weakness is still unattended continuous workflow (#5344), not missing GitHub events.
- B's Issue-label trigger is the new fact worth a bounded test only if #5344 remains open after its own closeout, and only under a source Issue that authorizes `Runtime: either` or `cloud`.
- C is worth a plan-and-routing check before any Chromebook worker is started. Do not start a worker as part of this review.

## Recommendation for Product Authority (not a decision)

1. Keep the current Local poller, wake loop, and dispatch runner. Do not retire this monthly review yet.
2. Close the recorded gap on #5344 before testing a second wake path.
3. If a later test is wanted, open a separate Issue with `Runtime: either`: one Automation on GitHub **Issue label changed** for `agent:cursor`, with a run cap, no comment-body trigger, and a measurement of missed events and time to claim. Prefer a self-hosted My Machines worker only after confirming the plan allows it.
4. Do not adopt GitHub Agentic Workflows or MCP subscriptions as the Local wake path.
5. After disposition, close #5451 and open the 2027-01-08 successor if the series continues. The Issue body's "2026-01-08" date is the next 8th of the month after December 2026, not a date already past.

## Sources

Fetched 2026-12-21: `https://cursor.com/docs/cloud-agent/automations`, `https://cursor.com/help/ai-features/automations.md`, `https://cursor.com/docs/cloud-agent/self-hosted`, `https://cursor.com/blog/self-hosted-machines` (2026-09-02), `https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/subscriptions`, GitHub Agentic Workflows v1.4.8 notes (2026-12-05) and gh-aw changelog. LGFC: `docs/ops/reports/cursor-github-connectivity-review-2026-11-20.md`, `docs/governance/standards/CURSOR-RUNTIME-ROUTING.md`, `docs/reference/ci/repository-runner-contract.md`, live wake status, runner API, and `lgfc-cursor-dispatch` runs. November community-forum leads were not re-used as facts.

## Next review

The series asks for a successor Issue dated for the 8th of the following month once Product Authority records a disposition for this review. The next date is 2027-01-08.
