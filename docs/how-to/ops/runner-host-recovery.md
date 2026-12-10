---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: Step-by-step recovery when the Chromebook self-hosted Cursor dispatch runner is offline, stalled, or halted beyond expected host sleep
Does Not Own: Day-2 Operations policy, runner registration design, or Administration & Communications wake routing
Canonical Reference: /docs/governance/OPERATIONS-AND-RECOVERY.md
Related Issues: #5930, #5793, #3212, #4567, #4570, #4587
Last Reviewed: 2026-12-10
---

# Runner host recovery (`lgfc-cursor`)

## Purpose

Restore the dedicated Chromebook Linux self-hosted runner that wakes Cursor Local via `lgfc-cursor-dispatch`, when GitHub shows it offline longer than host sleep allows, the systemd unit is down, or runner-health has halted after consecutive failures.

## Policy owner

Canonical ownership of runner host/service health and recovery is Day-2 Operations in `docs/governance/OPERATIONS-AND-RECOVERY.md` (section **Runner service operations**). This how-to is procedure only.

Registration and first-time setup remain in `docs/how-to/ci/configure-lgfc-cursor-dispatch-runner.md`. Contract facts: `config/github-actions/cursor-dispatch-runner.json` and `docs/reference/ci/repository-runner-contract.md`.

## Facts operators need

| Item | Value |
| --- | --- |
| Runner name | `lgfc-cursor-chromebook` |
| Required label | `lgfc-cursor` (also `self-hosted`, `linux`, `x64`) |
| systemd unit | `actions.runner.wdhunter465-next-starter-template.lgfc-cursor-chromebook.service` |
| Health workflow | **LGFC Cursor Runner Health** (`.github/workflows/lgfc-cursor-runner-health.yml`) |
| Dispatch workflow | **LGFC Cursor Dispatch** (`.github/workflows/lgfc-cursor-dispatch.yml`) |
| Sibling runner (do not confuse) | `lgfc-repo-runner` / `lgfc-chromebook-linux` — delivery/health only |

Host sleep overnight that makes GitHub report `offline` is **not** a fault by itself (#4567). Treat two consecutive offline health checks as the real-outage signal (#4570).

## Prerequisites

- Physical or remote access to the Chromebook Linux environment that hosts the runner
- Ability to run `systemctl` / `svc.sh` for the runner account
- Product Authority GitHub login `wdhunter465` for manual health re-enable when halted
- Outbound HTTPS to GitHub (port 443)

## Procedure

### 1. Diagnose

1. In GitHub → repository **Settings → Actions → Runners**, find `lgfc-cursor-chromebook` and note Online / Offline.
2. On the host:

```bash
systemctl status actions.runner.wdhunter465-next-starter-template.lgfc-cursor-chromebook.service
```

3. Check recent **LGFC Cursor Runner Health** runs for `RUNNER_OFFLINE_NOTICE`, hard failure, or a halt after three consecutive failures (#4587).
4. If the Chromebook was asleep and only one health check saw offline, wake the host and wait for the next check — do not open a duplicate OPS Issue for expected sleep.

### 2. Recover (service down or stale process)

1. Wake the Chromebook, keep it on power, and leave Linux running.
2. From the runner install directory (typical: `$HOME/actions-runners/lgfc-cursor`):

```bash
sudo ./svc.sh status
sudo ./svc.sh stop
sudo ./svc.sh start
sudo ./svc.sh status
```

3. Confirm GitHub shows the runner **Online** with label `lgfc-cursor`.
4. Optional proof: run **LGFC Cursor Runner Health** manually as `wdhunter465` with confirmation `CURSOR_RUNNER_HEALTH`.

If `svc.sh` is unavailable, temporary foreground `./run.sh` is a host-mode fallback only; prefer `svc.sh` for reboot persistence (see configure how-to).

### 3. Recover (health check halted)

After three consecutive failed health runs, scheduled checks pass with a halt notice until a person re-enables:

1. Confirm the host and systemd unit are healthy (steps above).
2. As `wdhunter465`, run **LGFC Cursor Runner Health** with confirmation `CURSOR_RUNNER_HEALTH` and re-enable `REENABLE_CURSOR_RUNNER_HEALTH`.
3. Confirm the run uploads `runner-health-reenabled` and later scheduled checks behave normally.

An online runner alone does **not** clear a halt.

### 4. Keep the host available when overnight dispatch is required

- ChromeOS **Settings → System preferences → Power**: while charging, avoid full sleep; turn off sleep when the cover is closed if dispatch must stay up.
- Leave the Linux development environment running so the systemd unit can reconnect when the host wakes.

## Do not

- Point product PR CI at `lgfc-cursor`
- Check out untrusted fork refs on this runner
- Place Production secrets or broad PATs in the runner environment
- Kill the GitHub Actions runner listener, `lgfc-wake-watchdog`, or `lgfc-wake-ctl` as a “fix” without the svc.sh stop/start path above
- Confuse this recovery with the separate `lgfc-repo-runner` delivery runner

## Rollback / remove (last resort)

Only when decommissioning or replacing the runner (Product Authority):

```bash
sudo ./svc.sh stop
sudo ./svc.sh uninstall
./config.sh remove --token "<removal-token>"
```

Re-registration steps are in `docs/how-to/ci/configure-lgfc-cursor-dispatch-runner.md`.

## Related

- Emergency / unavailable Production: `docs/how-to/ops/run-emergency-recovery.md`
- Ops policy: `docs/governance/OPERATIONS-AND-RECOVERY.md`
