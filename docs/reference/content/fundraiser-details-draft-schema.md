---
Doc Type: Reference
Audience: Human + AI
Authority Level: Controlled
Owns: The draft-row shape checked before anyone stages fundraiser Daily Details
Does Not Own: The draft copy, prize names, a Production write, or Givebutter configuration
Canonical Reference: /docs/reference/design/fundraiser-details.md
Related issues: #4434
Last Reviewed: 2026-12-01
---

# Fundraiser Daily Details draft schema

`scripts/content-pipeline/validate-fundraiser-details.mjs` checks a JSON file of draft rows and prints the request bodies. It does not post them.

## Row

| Field | Rule |
| --- | --- |
| `publish_date` | `YYYY-MM-DD`. The file must contain each date from 2027-02-01 through 2027-03-01 once. That is 29 dates. |
| `publish_time` | `10:00` |
| `title` | Required, non-empty |
| `body_md` | Required, non-empty |
| `social_caption` | Optional |
| `image_url` | Optional. When set, it must be `https://s3.<region>.backblazeb2.com/LouGehrigFanClub/<object>` |
| `image_alt` | Required when `image_url` is set |

The key printed beside each request is `home.fundraiser-daily-details.YYYY-MM-DD`. The create route builds that key itself. The script does not send `updated_by`.

## Claim guard

A row fails when its title, body, caption, or alt text contains `100%`, `tax-deductible`, `tax deduction`, `sponsor`, or `endorse`, unless an allow-list entry for that date cites the exact sentence and that sentence is in the row.

```json
{ "entries": [{ "publish_date": "2027-02-04", "sentence": "The exact approved sentence." }] }
```

## Award wording and member data

Text that mentions an award, a prize, or a winner must say that it goes to the highest funds, donors or points on the leaderboard as of the close, and that Givebutter handles donations. It must not name a random draw, raffle, drawing, or lottery.

A row fails when the text contains an email address, a phone number, or a member id.

## Run

```text
node scripts/content-pipeline/validate-fundraiser-details.mjs --input rows.json --allow claims.json
```

Exit 0 prints `{ "ok": true, "problems": [], "requests": [...] }`. Exit 1 prints the problems and still prints a request for every row that has a real date. Nothing is written to Production.
