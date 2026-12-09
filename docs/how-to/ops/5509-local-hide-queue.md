---
Doc Type: How-To
Audience: Human + AI
Authority Level: Procedure
Owns: Prepared Local hide inputs for #5509; Cloud prep only
Does Not Own: Applying hide/purge; Production D1 writes
Canonical Reference: /docs/how-to/ops/duplicate-photo-remove.md
Related Issues: #5509, #4708, #4707
Last Reviewed: 2026-12-08
---

# #5509 Local hide queue (Cloud prep)

Cloud cannot dispatch `OPS — Duplicate photo remove` (`github.actor == wdhunter465`). This page lists **dry-run-ready** hide inputs computed from public `/api/photo-media/<id>` bytes via `computePerceptualHash`.

Machine-readable twin: `scripts/ops/duplicate-photo-hide-queue-5509.json`.

## Steps

1. Spot-check keep/remove on #5509 against the live photos (Product Authority hide-first Go is already recorded on #4708 / #5509).
2. For each ready row below, open Actions → **OPS — Duplicate photo remove (#4708)** with `mode=hide`, `issue=5509`, `remove=<remove input>`, `keep=<keep input>`, `apply=false`.
3. When the dry-run summary matches, re-run from `main` as `wdhunter465` with `apply=true` and `confirm=confirm`.
4. After hides land, add reviewed pairs to `scripts/ops/duplicate-photo-reviewed.json` if the daily sweep should stop re-reporting them.
5. Full procedure detail: `docs/how-to/ops/duplicate-photo-remove.md`.

## Ready rows

| remove | keep | remove input | keep input |
| --- | --- | --- | --- |
| 9404 | 856 | `9404:710570895f96d679` | `856:710570895f96d679` |
| 9405 | 9401 | `9405:c474754eb8ead0f8` | `9401:c474754eb8ead0f8` |
| 9406 | 9402 | `9406:aa973c53f935262e` | `9402:aa973c53f935262e` |
| 9407 | 9403 | `9407:7036242e6e2eae9a` | `9403:7036242e6e2eae9a` |
| 9408 | 856 | `9408:710570895f96d679` | `856:710570895f96d679` |
| 9409 | 9401 | `9409:c474754eb8ead0f8` | `9401:c474754eb8ead0f8` |
| 9410 | 9401 | `9410:c474754eb8ead0f8` | `9401:c474754eb8ead0f8` |
| 9411 | 9402 | `9411:aa973c53f935262e` | `9402:aa973c53f935262e` |
| 9412 | 9402 | `9412:aa973c53f935262e` | `9402:aa973c53f935262e` |
| 9413 | 9403 | `9413:7036242e6e2eae9a` | `9403:7036242e6e2eae9a` |
| 9414 | 9403 | `9414:7036242e6e2eae9a` | `9403:7036242e6e2eae9a` |
| 9415 | 856 | `9415:710570895f96d679` | `856:710570895f96d679` |
| 9416 | 856 | `9416:710570895f96d679` | `856:710570895f96d679` |
| 9429 | 9428 | `9429:777bfeb5ecca2ae6` | `9428:77bb76b5ecca2ad6` |
| 9430 | 9401 | `9430:c474754eb8ead0f8` | `9401:c474754eb8ead0f8` |
| 9435 | 9402 | `9435:aa973c53f935262e` | `9402:aa973c53f935262e` |
| 9469 | 9470 | `9469:20ac40d05ec47888` | `9470:20ac42d05ecc7881` |
| 9472 | 9473 | `9472:7f04aaf490b49050` | `9473:7d84aaf490b49052` |
| 9549 | 9421 | `9549:69e5f9515973f3d7` | `9421:ebf5f1515973dbd7` |
| 9561 | 859 | `9561:a8a60a9eba166c09` | `859:29a60a969a562c09` |
| 9564 | 862 | `9564:da7525ca44e3e162` | `862:da75a5ca44a3e142` |
| 9577 | 9576 | `9577:75c51656b9a5a175` | `9576:75c51656b9a5a175` |
| 9582 | 9570 | `9582:e4acb5757ef55eb6` | `9570:e4acb5757ef55eb6` |
| 9686 | 9685 | `9686:0000809556000000` | `9685:0000808617220000` |

Generated at (UTC): `2026-12-08T21:01:00.502Z`
