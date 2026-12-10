---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: Detecting and repairing missing Backblaze B2 objects when D1 photo addresses drift (relationship check → restore or unpublish)
Does Not Own: Soft-delete takedown of published records; D1 backup/restore; Production deletes without a Go
Canonical Reference: /docs/governance/OPERATIONS-AND-RECOVERY.md
Related Issues: #5932, #5793, #4469, #4683
Last Reviewed: 2026-12-10
---

# B2 object restore / repair (D1 address drift)

## Purpose

When D1 says a photo is publishable but Backblaze B2 no longer returns the object (HTTP 404 or non-image), detect the drift, choose restore versus unpublish, and record evidence. This is distinct from content takedown soft-delete (`docs/how-to/website/takedown-soft-delete-and-recovery.md` and the published-record removal runbook).

## Policy and evidence owners

| Concern | Document / tool |
| --- | --- |
| Day-2 recovery policy | `docs/governance/OPERATIONS-AND-RECOVERY.md` |
| Recorded B2/D1 exercise + Dev drift finding | `docs/how-to/ops/recovery-exercise-records.md` (2026-10-19) |
| Read-only relationship check | `scripts/ops/b2-d1-relationship-check.mjs` |
| Photo-address monitor follow-on | #4683 |

## Facts operators need

| Item | Value |
| --- | --- |
| Production site base | `https://www.lougehrigfanclub.com` |
| What D1 holds | Photo address / id that the site lists as publishable |
| What B2 holds | The object bytes behind that address |
| Production exercise (2026-10-19) | **14 / 14** OK |
| Development exercise (2026-10-19) | **4 / 844** OK (840 HTTP 404) — Dev drift; does not by itself mean Production is broken |

## Prerequisites

- Ability to run Node against the repo checkout
- Outbound HTTPS to the site under test (public URLs; the relationship check is read-only)
- Product Authority Go before any Production B2 upload, D1 write, or hard delete
- For Development refresh: the approved `ops-d1-prod-dev-refresh` path (separate decision)

## Procedure

### 1. Detect drift (read-only)

1. From the repository root:

```bash
node scripts/ops/b2-d1-relationship-check.mjs --base https://www.lougehrigfanclub.com
```

2. Read the counts. Failed photos are listed by id and reason (`http_404`, `not_an_image`, `timeout`, or `network_error`).
3. Optional: add `--fail-on-missing` so CI or a monitor exits non-zero when any address fails.
4. Record date, base URL, and counts on the OPS or source Issue (names/ids only).

For Development drift, point `--base` at the branch preview URL that serves the Development database — do not treat Dev 404 counts as a Production outage.

### 2. Classify each missing object

For every failed id:

1. Confirm the D1 row is still meant to be publishable (rights / suppress flags).
2. Decide one path:
   - **Restore object** — the file should exist; re-upload the canonical bytes to the expected B2 key (Product Authority / operator with write-capable B2 credentials; never commit keys).
   - **Unpublish / suppress** — the object is gone and will not return; remove it from the public list through the approved editorial suppress or removal runbook (not an ad-hoc D1 connector write).
   - **Development-only drift** — prefer Production→Development refresh when the gap is Dev inventory vs Production B2, per the recovery exercise finding.

### 3. Restore (Production write — needs Go)

1. Obtain Product Authority Go on a named Issue (#5752 route for any Production D1 change; B2 write is operator-controlled).
2. Upload the correct object to the B2 key the site address expects (least-privilege application key; rotate per `docs/how-to/ops/credential-rotation.md` if exposure is suspected).
3. Re-run the relationship check from step 1 until that id returns an image.
4. Record the Issue number, object key **name**, and re-check counts. No secret values.

### 4. Unpublish when restore is wrong

1. Follow the published-record removal / soft-delete how-tos when the content must leave the site.
2. Do **not** delete B2 objects or D1 rows from an agent session without an explicit Go and allowlist Issue.
3. Re-run the relationship check; the id should no longer appear as a publishable missing object.

### 5. Development drift

1. Reconfirm with the preview `--base` URL.
2. If Production is clean and Dev is not, open or continue the refresh decision (exercise record points at `ops-d1-prod-dev-refresh` + sanitization). Do not “fix” Dev by uploading random Production objects without that path.

## Do not

- Treat overnight or single-check noise on a preview URL as a Production B2 outage
- Mirror write-capable B2 secrets onto preview
- Hard-delete Production objects to clear a check without Product Authority
- Confuse this procedure with member/content soft-delete takedown

## Rollback

If a restore upload was wrong: replace the object with the last known-good bytes (same Go window) or suppress the row until a correct file exists. If a Dev refresh made Dev worse, stop and escalate — do not loop uploads from chat.

## Related

- Recovery exercises: `docs/how-to/ops/recovery-exercise-records.md`
- Credential rotation: `docs/how-to/ops/credential-rotation.md`
- Runner host recovery: `docs/how-to/ops/runner-host-recovery.md`
- Takedown soft-delete: `docs/how-to/website/takedown-soft-delete-and-recovery.md`
