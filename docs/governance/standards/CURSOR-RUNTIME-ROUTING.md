---
Doc Type: Governance Standard
Audience: Human + AI
Authority Level: Binding
Owns: LGFC Cursor runtime selection, local-versus-cloud invocation boundary, assignment runtime metadata, and local resume routing
Does Not Own: Cursor product configuration, local poller implementation, implementation scope, merge approval, or cloud billing
Canonical Reference: /AGENTS.md
Related Issues: #2477, #2489, #2667, #2997, #3013, #3212, #3424, #3605, #3611, #4296, #4311, #4783, #4982, #5029, #6217, #6222
Last Reviewed: 2026-12-20
---

# Cursor Runtime Routing

## Purpose

Define which Cursor runtime may execute LGFC repository work and prevent local execution instructions from accidentally invoking Cursor Cloud.

## Scope

In scope: local versus cloud invocation, label routing, auto-start versus in-session awareness, and what counts as evidence that Cursor is actually receiving GitHub state.

Out of scope: Chromebook sleep policy, creating the `CURSOR_RUNNER_HEALTH_TOKEN` GitHub secret, runner-scoped Cursor API keys, and host watchdog implementation (host-side items on #4296; secret provisioning is Product on #4311).

## Current known truth

Two local transports exist and they do different jobs (#4296):

1. **In-session awareness (open Composer Agent chat):** one owner runs the 1-minute loop from `~/.cursor/lgfc-always-on-loop.sh` with `notify_on_output` on `^AGENT_LOOP_TICK_lgfc_always_on`. Every open chat reads `~/.cursor/lgfc-wake-poll-inbox.json`. Startup does not `rebind`. Do not start a second loop. A chat that is not the recorded owner stays on standby for the loop. When nothing in the queue can move and this chat is the recorded owner, it starts exactly one loop and reports the PID (#5012). Owner restart applies to a stopped or aborted loop, not a halted one: a halt stays until Product Authority says resume (or "take over"), then the sequence is `resume`, `rebind`, start. A halt alone is incomplete: it stops the loop until `resume` and `rebind`, and it does not start a loop. A new-session instruction means halt the others, then resume, then rebind, then start this chat's loop. The wake loop is the checker after a pass; working the queue does not wait for a poll ask. An aborted loop is reported; the owner may restart one loop when the shared law allows and the halt file is absent (#4783 / #5012). A systemd/`nohup` loop writing only a logfile can be `poller_ok` while remaining `composer_inject_ok=false`.
2. **Cold auto-start (no live Composer session):** GitHub Actions `lgfc-cursor-dispatch` on runner label `lgfc-cursor` still launches identifiers-only `agent -p`. That starts a **new** Agent in the runner worktree. It does not inject into an already-open Composer chat. Dispatch preflight must round-trip `agent -p`; `agent status` is not sufficient (#4296).

`lgfc-cursor-runner-health.yml` must stay parse-valid GitHub Actions YAML. `permissions:` must not declare `administration` (invalid key; HTTP 422; empty-job failure on every push — #4311). `GITHUB_TOKEN` cannot call `listSelfHostedRunnersForRepo`. ONLINE/OFFLINE observation uses repository secret `CURSOR_RUNNER_HEALTH_TOKEN` (fine-grained PAT or GitHub App with Administration: Read). If that secret is absent, the job must succeed with `AUTH_NOT_CONFIGURED` and must not claim OFFLINE.

## Intended final state

Operators use the Composer loop for awareness in a live local session, and dispatch only to spawn Cursor when no such session exists. Docs, dispatch preflight, and runner health agree on that split. Runner-health failures mean OFFLINE/UNREGISTERED or AUTH_DENIED, never an unparseable workflow file. Host sleep, Cursor API-key storage, and creating `CURSOR_RUNNER_HEALTH_TOKEN` remain operator items (#4296 / #4311).

## Default runtime

LGFC implementation defaults to:

```text
Runtime: local
```

A source issue may select one of these stable values:

```text
Runtime: local
Runtime: cloud
Runtime: either
```

`cloud` or `either` requires explicit authorization in the source GitHub issue from Bill or Chat. Runtime must not be inferred from labels, branch names, prior sessions, or agent availability.

## Invocation boundary

`@cursor` is a Cursor Cloud invocation. It is prohibited for local LGFC work.

Local Cursor routing uses the following eligibility signal — labels and status only, no comment-marker protocol (#3013):

- source issue label `agent:cursor`;
- source issue label `handoff:ready` or `status:ready` (#4982); `handoff:ready` means ready to start work and is defined only in `docs/governance/WORK-QUEUES-AND-COLLABORATION.md` (#5029);
- issue is open and not already carrying an already-handed-off status label (`status:review`, `status:complete`, `status:post-merge-verify`).

There is no required resume/response comment. Comments are ordinary context Cursor reads after launch; they carry no routing or gating authority.

**Primary local auto-start (no live Composer session, #3212 Phase 4 / #4296):** GitHub Actions `lgfc-cursor-dispatch` on the dedicated Chromebook runner labeled `lgfc-cursor` invokes the fixed identifiers-only wrapper (`scripts/lgfc-cursor-dispatch/dispatch.mjs`), which launches authenticated local `cursor agent` / `agent` after an `agent -p` round-trip preflight. Contract: `config/github-actions/cursor-dispatch-runner.json`. How-to: `docs/how-to/ci/configure-lgfc-cursor-dispatch-runner.md`. Independent offline observation: `.github/workflows/lgfc-cursor-runner-health.yml`.

**Primary in-session awareness (live Composer Agent chat, #3605 / #3611 / #4296 / #4783):** one owner chat runs the 1-minute GitHub poller with Composer `notify_on_output`. Any open chat reads `~/.cursor/lgfc-wake-poll-inbox.json`. Startup does not `rebind`, and an aborted loop stays stopped. This is how PR gate failures, merges, and review comments stay visible while a chat is open. It is not a substitute for dispatch when no chat exists.

**Decommissioned (#3424):** Cursor Local Bridge is not an operationally supported primary local auto-start path. Host Bridge units stay stopped unless Product Authority authorizes temporary diagnostics.

**Not Composer awareness (#3212 Phase 4 / #4296):** automatic Bridge wake-packet delivery, scheduled Bridge watch, and a systemd/`nohup` poll-wake loop that only writes a logfile. Shared ingress predicate `scripts/cursor-bridge/lib/wake-ingress.mjs` remains in use by the dispatch workflow and must not be deleted with the Bridge package.

**Abandoned as a connection type (#3347 / #3340):** the non-AI `scripts/lgfc-event-wake` outbound poller / event-wake bridge prototype. Do not operate it as the Local pager. Historical reference only: `docs/reference/ci/event-wake-bridge-3340.md`.

**Approved diagnostic fallback only:** trusted manual `workflow_dispatch` on the retired wake workflow (confirmation `CURSOR_WAKE_DIAGNOSTIC`, actor `wdhunter465`), or explicit Product Authority re-enablement. Do not treat Bridge auto-start as primary. Do not treat a logfile-only poller as proof the Composer chat is awake.

Labels are the durable routing signal. They do not prove that a local Cursor process is running and must not be described as an automatic cloud invocation.

## Assignment requirement

Every Cursor assignment must declare `Runtime: local | cloud | either`.

For LGFC work:

- omitted runtime is invalid;
- `local` is the default selection;
- `cloud` or `either` requires explicit issue authorization;
- a runtime change requires a new GitHub-recorded decision before execution continues.

Per repo event (#6226 / #6217): call Local, retry Local once, then Cloud only when that Issue authorizes `Runtime: cloud` or `Runtime: either`. The next event starts at Local again. A failed event never reroutes later events, and a `Runtime: local` Issue is not switched to Cloud because Local failed.

## Local authority sources

Local Cursor resumes from repository-controlled state, not chat memory. The detailed procedures are:

- `docs/how-to/ci/configure-lgfc-cursor-dispatch-runner.md` (primary auto-start when no Composer session exists)
- `docs/governance/standards/CURSOR-RUNTIME-ROUTING.md` (this standard)
- `docs/ops/ai/chatgpt-cursor-handoff-workflow.md`
- `docs/reference/ci/cursor-local-bridge-contract.md` (decommissioned; historical Bridge contract)
- `docs/how-to/cursor/github-poll-wake-loop.md` (historical poll-wake archive; live Composer awareness is the always-on loop bound to this chat, #4296)

If a procedure conflicts with this standard, this standard controls runtime selection and the procedures must be corrected.

## Prohibited behavior

Do not:

- use `@cursor` to start, resume, revise, or remediate local LGFC work;
- treat a cloud-agent acknowledgement as evidence that the local agent is active;
- switch an assignment from local to cloud because local execution is delayed;
- invent an additional comment-marker gate on top of labels/status — labels and status are the sole execution authorization (#3013);
- rely on chat-only instructions for local resume.

## Session takeover and event routing (#6222)

A new Cursor session takes over from earlier Cursor sessions by the shared steps in `docs/governance/AGENT-EXECUTION.md` (Session takeover). Cursor adds the Model Auto check (Cursor only) and keeps one wake loop (#6223).

Each repository event is routed on its own (Product Authority, 2026-12-20, #6217): try Local, retry Local once (two attempts in all), then Cloud only where the source Issue authorizes it (Exception path below). The next event starts at Local again, and one failed response never reroutes later events. A Cloud session may summon Local by launching a session on the `penguin` worker. This adds no Cloud authorization of its own.

## Exception path

Cloud execution may be used only when the source issue explicitly states:

```text
Runtime: cloud
Cloud authorization: Bill | Chat — <issue comment reference>
```

The issue must also define cost/resource expectations, branch, allowed paths, validation, and review authority. A cloud exception does not become the default for successor work.

## Verification

For agent-authority or assignment-template changes:

1. Confirm the assignment contains exactly one Runtime field.
2. Search active authority for `@cursor`.
3. Retain `@cursor` only where it is explicitly identified as prohibited, historical, or cloud-only.
4. Confirm local instructions rely on `agent:cursor` + (`handoff:ready` or `status:ready`) labels and status only — no comment-marker requirement.
5. Run repository documentation-header and DIATAXIS checks.
