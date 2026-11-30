---
Doc Type: How-to
Audience: Human + AI
Authority Level: Supporting
Owns: How to run the synthetic sign-in check against a site, what it checks, what each result means, and what it will not do
Does Not Own: Creating the Production test accounts, or Product Authority's enablement of the scheduled Production run
Canonical Reference: /docs/reference/design/auth-model.md
Related Issues: #4682, #4657, #4443, #4414
Last Reviewed: 2026-11-30
---

# Synthetic sign-in check

## Purpose

A broken sign-in would go unnoticed until a member reported it. `scripts/ops/synthetic-signin-check.mjs` signs in as a test member (and optionally a test admin) and confirms the pages and endpoints that depend on a session.

**Option C (Product Authority, 2026-11-22):** the scheduled Production job runs **member-only** mode: join, member sign-in, session, Club Home data, `/fanclub`, and "member refused by admin". Admin sign-in stays out of GitHub Actions (no secret; admin address stays out of the repository).

## What it checks

In order, stopping nothing early except what depends on a failed sign-in:

1. `join_page`: `/join/` loads as a page.
2. `member_sign_in`: the test member signs in and a session cookie is set.
3. `member_session`: the session is the test member's, with the member role.
4. `fanclub_data`: the member-only Club Home data loads.
5. `fanclub_page`: `/fanclub/` loads.
6. `member_refused_by_admin`: an admin endpoint **refuses** the plain member. A pass means the admin gate still holds.
7. *(Full mode only)* `admin_sign_in`, `admin_endpoint`, `admin_page`.
8. `sign_out`: sessions are signed out, whatever happened.

If a sign-in fails, the checks that need it are `skipped` and the run fails.

## Procedure (Development / hand run)

```text
SYNTHETIC_BASE_URL=https://<development site> \
SYNTHETIC_MEMBER_EMAIL=<test member address> \
node scripts/ops/synthetic-signin-check.mjs --member-only
```

Full mode (member and admin) still needs `SYNTHETIC_ADMIN_EMAIL` and omits `--member-only`.

| Exit code | Meaning |
| --- | --- |
| 0 | Every check passed. A failed sign-out is a warning and does not fail the run |
| 1 | A check failed: read the table for which and why |
| 2 | Not configured or refused: nothing was checked. This is never a pass |

## Scheduled Production job

Workflow: `.github/workflows/ops-synthetic-signin-check.yml`.

- Runs every two hours and on `workflow_dispatch`.
- Uses the public synthetic member address from `docs/reference/operations/synthetic-signin-test-accounts.md` (not a repository secret).
- Stays inert until repository variable `SYNTHETIC_SIGNIN_READY=yes` after Product Authority creates the Production member row and records the Go on #4682.
- On failure with `--escalate`, opens or updates one Operations Issue (`OPS — Synthetic sign-in check — failure detected`) and keeps the job on the halt watcher's alert-only set so it is never silently disabled.

## What it will not do

- It creates no account and writes nothing except the sessions it signs out.
- It signs in once per account and never retries.
- It never prints the account addresses.
- It refuses to run against Production (`lougehrigfanclub.com`) unless you pass `--allow-production` and set `SYNTHETIC_PRODUCTION_ACK=yes`.
- Member-only mode does not prove admin sign-in (that is Option A / a later Cloudflare-side check).
