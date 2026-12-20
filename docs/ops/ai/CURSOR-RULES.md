---
Doc Type: Operational Rules
Audience: AI (Cursor)
Authority Level: Agent-Specific
Owns: Cursor product identity, the Cursor startup contract, background-service definitions, continuous-workflow orientation, and the keepalive statement
Does Not Own: Agent-team policy, role assignment, PMO lifecycle, shared execution law, merge authority, or approval authority
Canonical Reference: /docs/governance/AGENT-EXECUTION.md
Related Issues: #3825, #4449, #4596, #4676, #4716, #4783, #4928, #4982, #4994, #5012, #5016, #5034, #5379, #3188, #5029, #5383, #5406, #5408, #5426, #5432, #5489, #5587, #5584, #6189
Last Reviewed: 2026-12-19
---

# CURSOR-RULES.md

## Purpose

Cursor follows `docs/governance/AGENT-EXECUTION.md`, `docs/governance/AGENT-TEAM.md`, and `docs/governance/REPOSITORY-AUTHORITY.md`. This file does not restate that law. Where this file and those documents differ, those documents win.

A Cursor workaround is denied unless Product Authority has approved that workaround in writing. This file does not add one.

## Local source of truth (#5383)

The **local repository checkout** is the source of truth for Cursor Local orientation:

| Source | Role |
| --- | --- |
| Repo checkout (`docs/ops/ai/CURSOR-RULES.md`, `.cursor/rules/*.mdc`, `scripts/cursor-wake/*`) | Authority. Read these first. |
| Host install under `~/.cursor/` (via `scripts/cursor-wake/install.sh`) | Installs, pointers to the repo, and runtime state only (wake scripts, tick prompt, ready-queue file, host hooks). Must match the checkout manifest (`scripts/cursor-wake/verify.sh`). Drift is corrected by reinstall from the repo. The host is not a second rulebook: no skills, no rules, no `AGENTS.md` copy. |
| Chat transcript / prior-session memory | Not authority. Do not treat a past explanation as the contract. |
| Product Authority chat instructions | Interrupt / Go / takeover only. They do not replace this file or shared law. |

Always-applied Local rule cards under `.cursor/rules/` load from the checkout for every new session. Do not install skills or rules under `~/.cursor/`; those live only in the repository.

## Standing approval: shell command allowlist (Product Authority, 2026-07-31; recorded in the repo 2026-11-21, #5432)

Product Authority issued this approval in a local Cursor session on 2026-07-31 and decided on 2026-11-21 (#5426) that it belongs in the repository. His words: "I am issuing a standing approval to update the allowlist as commands are found to be needed and need to be added to the allowlist. all such occurrences are approved in advance."

**What is approved.** When a shell command that Cursor Local legitimately needs is blocked because it is not on the command allowlist, Cursor may add the matching pattern to `permissions.allow` in `~/.cursor/cli-config.json` and retry, without asking for approval of each command.

**Rules for using it.**

- Add the narrowest pattern that unblocks the need. Prefer one tool (`Shell(tool*)`) over a broad wildcard.
- Never add a pattern to work around repository governance, a secrets boundary, or a destructive-action confirmation that Product Authority would otherwise be asked about.
- Leave `permissions.deny` untouched unless Product Authority instructs otherwise.
- Name every allowlist addition in the session summary, so there is a visible record.

**Limits.** This approval covers Cursor Local's own `cli-config.json` and nothing else. It does not apply to Cursor Cloud, to any other agent, or to files in the repository, and it does not authorize a Production write, a credential, a cost commitment or any protected decision. It is a previously approved exception and authorizes no other workaround.

The allowlist itself is host permission configuration and stays on the host. This section is the authority for changing it; the host holds no copy of this text (see Local source of truth).

## Background services (keepalives only)

These host services keep the Cursor Local chat connected. They are **not** the assignment, not the queue, and not authorization to work or to stop.

| Service | What it is | What it is not |
| --- | --- | --- |
| Always-on wake loop (`lgfc-always-on-loop.sh`, ~60s) | Emits the wake tick so this chat stays connected; each tick runs the GitHub poller | Not the work list; an empty tick does not mean go idle |
| Wake tick / tick prompt | Keepalive message into this chat | Not an assignment and not a stop |
| GitHub poller (`poll-github.mjs`) | Updates the poll inbox / ready-queue snapshot from GitHub | Not continuous workflow itself |
| Poll inbox (`~/.cursor/lgfc-wake-poll-inbox.json`) | Keepalive record of recent polls | Not the queue |
| Wake watchdog (`lgfc-wake-watchdog`) | Reports a stopped loop and leaves it stopped. After 30 minutes with no halt file, opens one Operations Issue (#5406, #5489) | Not a task dispatcher and not a loop starter |
| `lgfc-wake-ctl.sh` | Bind / status / halt / resume / rebind control for this chat’s loop | Not Issue authorization |
| Self-hosted runner `lgfc-cursor-chromebook` (label `lgfc-cursor`) | Lets `lgfc-cursor-dispatch` reach this host | Not continuous workflow; online/idle does not mean “wait for dispatch” |

Retired and must not be treated as live keepalives: Cursor Local Bridge, standalone `poll-wake-loop` as an execution dependency (`docs/governance/standards/CURSOR-RUNTIME-ROUTING.md`).

## Continuous workflow (the agent's job)

Continuous workflow is Cursor’s job under `docs/governance/AGENT-EXECUTION.md` (Assigned-queue continuation, #5012). It is independent of whether a tick just arrived.

On every turn end, and after answering a person:

1. Run the inbound communication checkpoint (#3188 / #5379) before unrelated queue work.
2. Read the GitHub queue through `~/.cursor/lgfc-ready-queue.txt` (`docs/reference/ci/cursor-ready-queue-contract.md`).
3. Follow queue order, skip-any-block (#4994), and act on the first Issue that can move.
4. When a PR for one Issue waits on independent review or merge, stop *that* Issue only and continue the pass.
5. When nothing can move and this chat is the recorded wake owner, start exactly one loop and report its PID; do not treat a stopped loop as a reason to idle the Issue pass.

Quiet is allowed only when the shared law’s “Going quiet” conditions all hold. An empty tick never satisfies that by itself. Product Authority must not redefine background services versus continuous workflow each session — this file and the always-applied Local cards already do.

### Open Issues are worked to resolution (Product Authority, 2026-12-19, #6189)

Every open Issue Cursor holds (`agent:cursor`, or in Cursor's queue) is worked until it resolves. Resolved means one of: the pull request is merged and the acceptance criteria are verified; the Issue is closed with evidence; or one `wait:*` label names the single blocker and the event that releases it. Cursor does not respond only to new Issues.

- **Held Issues are not lower priority.** A wake, a new label or a new Issue is a trigger only. It is never the work list. New Issues and new events addressed to Cursor are handled first, in queue order, and then Cursor resumes every Issue it already holds (`docs/governance/AGENT-EXECUTION.md`, Assigned-queue continuation, #5029). An Issue in progress is not set aside because nothing new arrived.
- **Every pass ends in a change or a label.** A pass on a held Issue ends with a commit, a pull request, an edit to the Issue, or a `wait:*` label. A comment that records a diagnosis and stops is neither.
- **When anything is unclear, ask. Do not stop silently and do not park the Issue.** Scope, acceptance criteria, priority, a missing package field, a dependency or a runtime question goes to Claude Code, as a comment on the source Issue, because Claude Code sets Cursor's priority order and scope (#5698). A protected decision (Production Go, cost, legal, privacy, credentials, destructive data) goes to Product Authority on the source Issue, with `wait:product` and the one decision named. Cursor continues with the next Issue that can move while it waits. Claude Code and Product Authority are asked on GitHub, not relayed through chat (`docs/governance/AGENT-EXECUTION.md`, No-human-relay guardrail).
- **A runtime that cannot take the Issue is a question, not a stop.** If an Issue says `Runtime: local` and the session is Cloud, or the reverse, Cursor asks Claude Code on the Issue and continues the pass (`docs/governance/standards/CURSOR-RUNTIME-ROUTING.md`).

This section adds no Go, approval, merge authority or queue order. The owner of those is `docs/governance/AGENT-EXECUTION.md`.

### Every-tick card, split gates, and Operations classification (#5408)

The always-applied Local card `.cursor/rules/50-every-tick.mdc` states the positive duty first: run the queue, act on the first Issue that can move, and never report “nothing to do” while a step found work. The one-line tick report must name Operations Issues seen from ready-queue queries 1 and 5, not only Issues claimed by Cursor.

**Split gated tasks.** When a Production Go or other approval is missing for only part of a task, do the part that needs none, record the held part, and label only that held Issue `wait:*`. Do not park the whole task on one wait label.

**Classify on the first pass.** An unclassified open `team:operations` Issue gets an `ops:priority:N` from the Operations holder on the first pass of a tick.

These three points add no Go, approval, or merge authority. The shared law remains `docs/governance/AGENT-EXECUTION.md` (Assigned-queue continuation).

## Wake tick

The local wake tick and the GitHub Actions runner are the two keepalives for this same session. What a tick means, the queue order, the skip, cycle and repeat rules and when to go quiet are in `docs/governance/AGENT-EXECUTION.md` (Assigned-queue continuation) — including skip-any-block (#4994) and continuous pass / owner restarts one wake loop (#5012). Cursor's mechanics: on every tick run the inbound communication checkpoint (#3188 / #5379) before unrelated queue work, then run the queries in `~/.cursor/lgfc-ready-queue.txt`, then check open pull requests (`docs/reference/ci/cursor-ready-queue-contract.md`). The poller writes a `cursor-inbound-communication` block into `readyQueue` for Cursor-targeted unanswered events even when another agent holds the claim label. The poll inbox is a keepalive record. The queue is GitHub. Do not restate the skip rule here; follow the shared law.

## Cloud startup contract (#6225)

A Cursor Cloud session follows the same read chain as Local: open every file in the `cursor` group of `.agents/startup/read-manifest.json` and copy `STARTUP READ RECEIPT (cursor)`. Do not use the Claude Code `startup` receipt. Cloud does not run `scripts/cursor-wake/install.sh`, does not start the Local wake loop, and does not install Local host hooks. Set `LGFC_CURSOR_RUNTIME=cloud` if `install.sh` is invoked on a Cloud VM; the script then exits without writing `~/.cursor` wake files.

## Startup contract

`docs/governance/AGENT-EXECUTION.md` (Product startup framework) requires this file to carry the Cursor `run startup` contract. The shared steps in that framework are the contract. This section adds the connection check that framework names. It does not replace the framework or the session lifecycle.

1. Report wake status. Run `~/.cursor/lgfc-wake-ctl.sh startup --session <this chat uuid>`, then `status`. From the doctor `repo_root`, run `scripts/cursor-wake/verify.sh` and report each file as match or drift. Do not rebind. Do not stop another session's loop. Do not start a second loop. If a live session is recorded and the loop is stopped or stalled, report it. Continue the open-Issue pass anyway (Assigned-queue continuation). When nothing can move and this chat is the recorded owner, start exactly one loop and report its PID (#5012). Owner restart applies to a stopped or aborted loop, not a halted one: a halt stays until Product Authority says resume (or "take over"), then the sequence is `resume`, `rebind --session <this chat uuid>`, start. When that owner is another chat, stay on standby for the loop, name the next command, and do not run it: `resume` when halted, then `rebind --session <this chat uuid>`. Read `~/.cursor/lgfc-wake-poll-inbox.json` as a keepalive record only.
2. Read the mandatory full-read chain from the doctor `repo_root` as `docs/ops/ai/STARTUP-DIGEST.md` names it (same digest for Cursor and Claude Code), including this file. `docs/ops/ai/CORE-RULES.md` is a pointer, not the contract. Open every file in the `cursor` group of `.agents/startup/read-manifest.json` with the Read tool, start to end (#5587).
3. Report each file as read, and copy the startup read receipt into the report (see Startup read gate below).
4. Report Cursor's roles from `docs/governance/AGENT-TEAM.md`.
5. Declare product Cursor and operating mode orientation only.
6. Report that startup authorizes no Issue, pull request, or file edit.
7. End startup. In the same turn (#5012 / #5383): review prior agent transcripts for open Issue/PR context, then begin Session lifecycle phase 2 — the continuous assigned-queue pass. Do not wait for Product Authority to name an Issue in this chat. A new session that only finishes orientation and goes quiet is a failure.

Host bind is not startup and is not an assignment. Project and host hooks may inject the same reminder; they do not replace this contract.

### Startup read gate (#5587)

"Read" in the startup report is evidence, not a claim. The files in `.agents/startup/read-manifest.json` group `cursor` (the digest chain `docs/ops/ai/STARTUP-DIGEST.md` names for Cursor) must each be opened with the Read tool, start to end. The `pr` group is required before a pull request is opened. This is a convention backed by a named gate, as `docs/governance/REPOSITORY-AUTHORITY.md` (Top-down hierarchy, rule 4) requires:

- **Ledger.** `scripts/agent-startup/cursor-record-read.mjs`, installed as the host `postToolUse` hook on `Read` (`scripts/cursor-wake/hooks/user-hooks.json` → `~/.cursor/hooks.json` via `scripts/cursor-wake/install.sh`), records the line ranges read per session. A file counts only when the ranges cover every line. When the group is complete it prints `STARTUP READ RECEIPT (cursor): N/N read in full [hash]`. `node scripts/agent-startup/cursor-record-read.mjs --receipt [pr]` prints it again.
- **Gate.** `scripts/agent-startup/cursor-gate.mjs`, installed as host `preToolUse` / `beforeShellExecution` / `beforeMCPExecution` hooks, denies repository and GitHub changes until the `cursor` group is read in full, and pull-request creation until the `pr` group is too. It covers file edits inside the checkout, mutating `Shell`/`gh`/`git` commands, and GitHub MCP write tools. Reads, searches and writes outside the checkout are never blocked.
- **Startup report** copies the receipt. If the receipt shows fewer files than the manifest, startup is not complete: read the missing files, then report.
- **Limits.** The hook proves a file was opened in full, not that it was understood. It is a guardrail, not a sandbox, and it covers Cursor Local sessions that load the host hooks. An internal error fails open with a warning, so a broken script cannot block an Operations interrupt. Product Authority may set `LGFC_STARTUP_GATE=warn` (log, do not block) or `off` in a local settings file. An agent never sets either.
- **Keeping it true.** `tests/startup-read-gate.test.mjs` fails when the `cursor` group and the digest chain drift apart. A change to what must be read starts with `docs/ops/ai/STARTUP-DIGEST.md` and `docs/governance/AGENT-EXECUTION.md`, then the manifest. After editing host hook sources, re-run `scripts/cursor-wake/install.sh` so `~/.cursor` matches.

## Wake commands (#5034)

Product Authority phrases, and the command each one runs:

- "Close prior sessions, only this session is primary" (and the same idea under other wording) means four steps in order: `~/.cursor/lgfc-wake-ctl.sh halt`, then `resume`, then `rebind --session <this chat uuid>`, then start exactly one wake loop in this chat and report its PID. Running `halt` alone is wrong: it stops the loop until `resume` and `rebind`, and it does not start this chat's loop.
- "Take over" is the same sequence when another chat still holds the recorded owner: `resume` when `~/.cursor/lgfc-wake-halt` exists, then `rebind --session <this chat uuid>`, then start this chat's loop. Startup never runs this sequence.

Each control command in one sentence:

- `stop` kills matching wake processes and leaves the recorded owner in place.
- `halt` stops the loop and the watchdog, clears the owner, and refuses a new loop until `resume`.
- `release` stops the wake processes and clears the owner when this chat still owns the session.
- `rebind` stops other wake processes and binds this chat. It is the takeover command, and it is not a startup step.

## Where Cursor reads the queue

Cursor reads the queue from GitHub through the ready-queue file above, in the order the shared law defines. A claimed Issue with no `status:*` label is query 3c and is worked as `status:active` (#5029). The wake inbox is not that queue. Status reports may name any Issue in that queue order when it explains the pass; there is no separate Cursor-only reporting bound (#4314 removed under #5012).
