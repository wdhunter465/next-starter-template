---
Doc Type: Operations Report
Audience: Human + AI
Authority Level: Informational
Owns: The research review of Cursor Local to GitHub connectivity and wake options for #5451, dated 2026-12-21, with a fit assessment against the current LGFC design
Does Not Own: The wake design, runner contract, Cursor runtime routing, any adoption or experiment decision, or Product Authority disposition
Canonical Reference: /docs/reference/ci/repository-runner-contract.md
Related Issues: #5451, #3213, #5344, #4982, #5012
Last Reviewed: 2026-12-21
---

# Cursor to GitHub connectivity review, 2026-12-21

## Purpose and limits

This is the 2026-12-08 scheduled review on #5451, performed on 2026-12-21 after the calendar gate passed. It asks the same question as #3213 and the 2026-11-20 report: what supported, zero-incremental-cost mechanism could give Cursor Local reliable GitHub event awareness and wake, with less complexity or exposure than a self-hosted runner on a public repository.

Limits:

- Official Cursor and GitHub pages were checked through search summaries and the Automations help page. Full vendor pages were not read end to end.
- Community forum posts are leads only.
- No setting, workflow, label, wake loop, runner, or credential was changed. Product Authority decides disposition.
- This report does not close #5451 and does not open the January successor. Those steps wait on that disposition.

## What LGFC runs today

Checked on 2026-12-21 from the repository and the Chromebook host:

- The repository `wdhunter465/next-starter-template` is public.
- Self-hosted runner `lgfc-cursor-chromebook` is online and idle. Label path: `lgfc-cursor`.
- One wake loop is running. Recorded owner is another Local session. This review did not start, stop, or rebind a loop.
- Runtime routing still splits in-session awareness (local wake loop and poller) from cold auto-start (`lgfc-cursor-dispatch` on the self-hosted runner). Dispatch starts a new Agent. It does not inject into an already-open chat. Source: `docs/governance/standards/CURSOR-RUNTIME-ROUTING.md`.
- Default runtime remains `local`. Cloud or either still needs source-Issue authority.
- #5344, the unattended-start gap, is still open.

The November finding still holds: event delivery while a session is running is not the recorded weakness. Starting a session when none is open is.

## Candidates compared with 2026-11-20

| Candidate | Change since 2026-11-20 | Wake Cursor Local? | Public-repo note | Cost |
| --- | --- | --- | --- | --- |
| A. Local poller, wake loop, self-hosted runner | Still the live baseline. Runner online on this review. | Yes, while a session or dispatch can run | No inbound port on the poller. Runner is the public-repo exposure already accepted | Zero added |
| B. Cursor Automations on GitHub events | Help page still lists Cloud Agent runs on PR, comment, label, and CI events. A November forum reply says an Automation cannot post into an existing local Agent chat | Starts a cloud agent, not the open Local chat | PR triggers skip fork PRs | Draws on the plan pool |
| C. Self-hosted worker / My Machines | Current docs describe outbound HTTPS workers and GitHub routing with `self_hosted=true` or `pool=<name>`. On a public repo, only OWNER or COLLABORATOR comments can select a team pool | Can run tools on our machine, still as a Cloud Agent session | Public-repo comment routing is restricted to OWNER/COLLABORATOR | Machine is ours; model usage on the plan. Team plan is named for pool workers |
| D. Agent SDK GitHub hooks | No new first-party evidence in this review that they wake Cursor Local | Not shown | Account connection | Plan requirements still unclear |
| E. GitHub Agentic Workflows | Generally available 2026-10-28. Cursor is listed as a sample engine | Runs an agent in Actions. Does not wake Cursor Local | Read-only defaults and sandbox | Copilot engine needs a Copilot license; other engines have their own usage |
| F. MCP subscriptions | No LGFC server publishes repository events | Only if a client acts on the stream | Not in the current stack | None by itself |
| G. Local chat event watch | Forum reply, 2026-11-05: a local Agent chat can watch a PR, CI, or Linear issue and wake in that same chat. If the laptop is asleep, it picks the event up on reconnect. Scheduled wake of a local chat was not available | Yes, for an already-open local chat | No new inbound port | Plan usage |

## Fit assessment

- No candidate replaces the current design on its own.
- B and G still do not start a Local session when none is open. G only helps a chat that is already open.
- C is better documented than in November, including public-repo limits. It is still a Cloud Agent runtime, so LGFC would need source-Issue authority before using it for repository work. It was not tested on this Chromebook in this review.
- E still does not wake Cursor Local. It is not a fit for this question.
- Security on the public repository: Automations and Agentic Workflows can ingest Issue and comment text. That remains a prompt-injection exposure. The current dispatch path sends identifiers only.
- Zero incremental cost: A adds none. B, C, and G stay inside the existing Cursor plan only while usage stays in the pool and on-demand usage stays off. E is not zero-cost if it needs a Copilot license or another paid engine.

## Recommendation for Product Authority (not a decision)

1. Keep the review series. No superior replacement is in place.
2. Keep #5344 as the first gap. The December evidence does not close it.
3. Do not switch the default runtime to cloud Automations or a self-hosted worker pool without a separate Issue and an explicit runtime decision.
4. If a test is wanted, keep it bounded: one non-Production Issue, a run cap, and a measure of missed events. Do not change the live wake loop or runner as part of that test.
5. After disposition, close #5451 and open the 2027-01-08 successor if the series continues.

## Sources

- `docs/ops/reports/cursor-github-connectivity-review-2026-11-20.md`
- `docs/governance/standards/CURSOR-RUNTIME-ROUTING.md`
- Host check 2026-12-21: runner `lgfc-cursor-chromebook` online; wake status recorded without changing it
- Cursor Automations help: `https://cursor.com/help/ai-features/automations.md`
- Cursor self-hosted pool docs, search summary of `https://cursor.com/docs/cloud-agent/self-hosted-pool`
- GitHub changelog, Agentic Workflows generally available, 2026-10-28
- Cursor forum thread on Automations and local Agent chats, 2026-11-05, used as a lead only

## Next review

The next date in the series is 2027-01-08, after Product Authority records a disposition for this review.
