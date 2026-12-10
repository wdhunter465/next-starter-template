---
Doc Type: Operations
Audience: Human + AI
Authority Level: Operational Authority
Owns: Live operating procedures, incident response, monitoring, operator workflows
Does Not Own: Redefining design/architecture/platform specs; historical records
Canonical Reference: /docs/governance/OPERATIONS-AND-RECOVERY.md
Related Issues: #5944, #5793, #5942, #5930, #5931, #5932
Last Reviewed: 2026-12-10
---

# Rollback Playbook (MASTER)

## Purpose

Provide steps and decision rules for restoring stability after a failed deploy or outage. Day-2 policy owner: `docs/governance/OPERATIONS-AND-RECOVERY.md`. Detailed how-tos are listed under Related.

## When to Rollback

Rollback if:

- Production is broken
- Core feature unavailable
- Data integrity at risk

## Rollback Strategy

Preferred order:

1. Revert last PR (Model A one-step when that is the controlled action)
2. Redeploy last known-good Production Pages deployment
3. Restore prior configuration / bindings only with recorded authority

## Targets

Code, CI workflows, Cloudflare deploy state, and D1 schema (only with safe migrations). Pages rollback does not reverse D1 or B2 object writes.

## Related how-tos

| Failure mode | How-to |
| --- | --- |
| Website Production Pages | `docs/how-to/website/website-production-rollback.md` (#5942 refresh PR when open) |
| Recorded recovery exercises | `docs/how-to/ops/recovery-exercise-records.md` |
| Emergency / unavailable Production | `docs/how-to/ops/run-emergency-recovery.md` |
| Runner host (`lgfc-cursor`) | `docs/how-to/ops/runner-host-recovery.md` (#5930 / PR #5933) |
| Credential rotation | `docs/how-to/ops/credential-rotation.md` (#5931 / PR #5935) |
| B2 object / D1 address drift | `docs/how-to/ops/b2-object-restore.md` (#5932 / PR #5937) |

Profiles and evidence fields: `docs/reference/delivery/delivery-and-rollback-profiles.md`.
