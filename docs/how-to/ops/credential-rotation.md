---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: Step-by-step rotation checklist for LGFC Production secrets by class, with revoke and verify steps
Does Not Own: Which credentials Product Authority must authorize; platform isolation rules; secret values
Canonical Reference: /docs/governance/standards/secrets-rotation_MASTER.md
Related Issues: #5931, #5793, #4691
Last Reviewed: 2026-12-10
---

# Credential rotation (Production secrets)

## Purpose

Rotate a Production secret safely: replace the value in the store Product Authority owns, revoke or disable the old value, verify dependents, and update the asset-register expiry row when one exists. Names only — never put secret values in Issues, PRs, chat, or the repository.

## Policy owners

| Concern | Canonical document |
| --- | --- |
| Rotation triggers and storage classes | `docs/governance/standards/secrets-rotation_MASTER.md` |
| Credential / vendor authorization stops | `docs/governance/PLATFORM-AND-ENVIRONMENT.md` (Credentials and external services) |
| Recorded expiry watch (names only) | `docs/reference/platform/lgfc-asset-register.md` + `scripts/ops/secret-expiry-watch.mjs` (#4691) |

Product Authority authorizes credentials, cost, and vendor access. Agents do not invent new secrets or paste values.

## Triggers (rotate now)

From the secrets-rotation standard:

- Suspected or confirmed exposure
- Staff or vendor access change
- Platform or account migration
- Recorded expiry inside the watch window (OPS EXCEPTION from secret-expiry-watch)

## Procedure

### Universal checklist (every secret class)

1. **Authorize.** Confirm Product Authority approval on the source Issue when the secret is new, paid, or material (`PLATFORM-AND-ENVIRONMENT.md` protected stop).
2. **Inventory dependents.** List every consumer (GitHub Actions secret name, Cloudflare Pages/Workers binding, Zapier connection, Buffer app, B2 key id, runner env). Names only.
3. **Mint the replacement** in the vendor console (GitHub, Cloudflare, Backblaze, Meta, Google, etc.). Do not echo the value into logs.
4. **Write the new value** only into the approved secret store (GitHub encrypted secrets and/or Cloudflare project secrets — never the git tree).
5. **Cut over dependents** one surface at a time when possible (Actions first, then Pages bindings, then external automations).
6. **Verify.** Run the smallest read-only or dry-run check that proves the new credential works (health workflow, dry-run dispatch, documented smoke).
7. **Revoke the old credential** in the vendor console so a leaked prior value cannot keep working.
8. **Record.** Update the asset-register expiry table row if the secret is tracked there (`<!-- asset-register:expiry:* -->` markers). Close or comment on any open `ops-exception` expiry Issue with names only.
9. **Evidence.** Note rotation date and secret **name** on the source Issue. Never the value.

### By secret class

### GitHub Actions repository secrets

- Store: repository **Settings → Secrets and variables → Actions**
- After rotate: re-run the workflow that consumes the secret (prefer `workflow_dispatch` dry-run when one exists)
- Revoke: delete or rotate the upstream token that was pasted into GitHub; removing the GitHub secret alone does not invalidate a still-valid PAT at the provider

### Cloudflare Pages / Workers secrets and bindings

- Store: Cloudflare dashboard project secrets / environment variables for the Production project
- Do not mirror Production `ADMIN_TOKEN`, write-capable B2 secrets, or MailChannels enablement onto preview/component unless Product Authority recorded an exception (`PLATFORM-AND-ENVIRONMENT.md`)
- After rotate: trigger a Production deployment from `main` only through the normal delivery path; confirm the bound Worker/Pages function still serves
- Revoke: remove the previous secret version in Cloudflare and at the upstream provider

### Backblaze B2 keys

- Names only in docs; write-capable keys are operator-controlled
- Prefer a new application key with least privilege; update Cloudflare / sync scripts that reference the key **name**
- Related helper (names/sync, not values): `scripts/ops/sync-b2-secrets-to-pages.mjs`
- Revoke: delete the old application key in Backblaze immediately after cutover

### Zapier / Buffer / social automation

- Rotate inside the Zapier and Buffer consoles; update connected accounts
- Payload contracts stay in reference docs (for example `docs/reference/operations/social-crosspost-zapier-payload-contract.md`) — no secrets there
- Verify with a controlled dry-run or next scheduled post watch; do not post live content solely to test a key without Product Authority

### Cursor dispatch / runner-related tokens

- Runner registration tokens are short-lived; re-register per `docs/how-to/ci/configure-lgfc-cursor-dispatch-runner.md` when replacing the runner
- Do not place broad PATs or Production secrets in the `lgfc-cursor` runner environment (`config/github-actions/cursor-dispatch-runner.json`)
- Host recovery (service down) is separate: `docs/how-to/ops/runner-host-recovery.md`

### Discovery / third-party API tokens (NYPL, Calisphere, Flickr, Trove, …)

- Request through Product Authority / `request_credential` — do not commit keys
- After rotate: re-run the opt-in collector against that source only; store rights text as evidence, never the token
- Open Ask Issues when credentials are missing (pattern: #5908)

## Rollback

If the new credential fails verification:

1. Restore the previous value in the secret store **only if** it was not yet revoked and Product Authority accepts the risk window
2. Re-verify dependents
3. Open or update an OPS Issue with the secret **name** and failure symptom; fix before revoking the last known-good key

If the old credential was already revoked and the new one fails, escalate to Product Authority — do not invent a third key in chat.

## Related

- Emergency recovery: `docs/how-to/ops/run-emergency-recovery.md`
- Runner host recovery: `docs/how-to/ops/runner-host-recovery.md`
- Asset register: `docs/reference/platform/lgfc-asset-register.md`
