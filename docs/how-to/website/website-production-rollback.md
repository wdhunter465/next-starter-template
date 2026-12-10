---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: Website Production Pages rollback procedure after a bad deploy or failed post-deploy verification
Does Not Own: Cloudflare account administration; D1 or B2 restore; Day-2 Ops policy
Canonical Reference: /docs/governance/OPERATIONS-AND-RECOVERY.md
Related Issues: #5942, #5793, #2039, #2047, #4469
Last Reviewed: 2026-12-10
---

# Website Production Rollback

## Purpose

Define the rollback path when post-deploy verification fails on Production (Cloudflare Pages). Prefer a one-step deployment restore of the last known-good Production deployment. Policy and rollback profiles: `docs/governance/OPERATIONS-AND-RECOVERY.md`, `docs/reference/delivery/delivery-and-rollback-profiles.md`.

## Prerequisites

- Confirm the failure is Production (not preview-only)
- Note the live Production deployment id and commit before changing anything
- Product Authority / CMO path for the Production-tier decision when required by delivery policy

## Procedure

1. Stop queue advancement on the failing work; open or update a bounded remediation Issue (do not widen scope).
2. In Cloudflare Pages → Deployments, use **Rollback to this deployment** on the last known-good **Production** row (not a preview row). Recorded exercise: `docs/how-to/ops/recovery-exercise-records.md` (2026-11-22 Passed).
3. Verify the site returns HTTP 200 on critical routes and smoke checks pass on the rolled-back build.
4. Keep remediation on a bounded Issue/PR; do not batch unrelated fixes into the rollback.
5. Record rollback evidence on the source Issue (deployment ids, commits, time in America/New_York or UTC labeled).

## Stop conditions

- Public route regression on auth, legal, or join flows
- False live fundraiser claims appear
- Admin-only staging content exposed on public routes

## Limits

- Pages rollback does not reverse D1 schema changes or B2 object writes — use D1/B2 recovery paths separately (`docs/how-to/ops/recovery-exercise-records.md`, `docs/how-to/ops/b2-object-restore.md`).
- A failed preview build is not a Production rollback signal (`pages-deploy-failure-alert.md` acts on the default branch).

## Related

- Master rollback playbook: `docs/ops/rollback_MASTER.md`
- Runner host recovery (dispatch, not Pages): `docs/how-to/ops/runner-host-recovery.md`
- Emergency recovery: `docs/how-to/ops/run-emergency-recovery.md`
