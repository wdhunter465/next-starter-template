---
Doc Type: Reference
Audience: LGFC operators, researchers, editors, and AI implementation agents
Authority Level: Controlled
Owns: Candidate-story ledger for #6134 item 2, including held source conflicts
Does Not Own: Story publication, D1 or B2 writes, rights decisions, or loader batch files
Canonical Reference: /docs/how-to/ops/load-a-story-batch.md
Related Issues: #6134, #6314, #5479, #5225
Last Reviewed: 2026-12-30
---

# Gehrig candidate-story ledger (#6134 item 2)

## Purpose

This ledger is the reference list of candidate stories for the #6134 library gap. One row is one candidate story with a tag slug, the same unit the story loader uses. Nothing here is published. This file is not a loader batch and must not be copied into `data/stories/`.

Ordinary biography facts need two agreeing trusted publishers (#5479). A quotation needs three sources. Rights stay `pending` until a separate rights decision. A cleared picture is a column, not a filter. Whether a row counts toward 396 remains Product Authority's call.

## How to read a row

| Column | Meaning |
| --- | --- |
| Tag | Loader slug |
| Candidate story | The fact grouping, not a published draft |
| Sources | Two trusted publishers already recorded on #6134 |
| Rights | Always `pending` in this ledger |
| Intended channel | Planned use; not a publication Go |
| Cleared picture | `unknown` until a cleared B2 picture is recorded |
| Quotation | `no` unless the row is a quotation; quotations need three sources |
| Load state | Whether a later batch already used a related tag |

## Candidate stories

Rows below are the tagged candidate-story summaries posted on #6134 on 2026-12-22. The earlier one-source four-homers row is superseded by the two-publisher row.

| Tag | Candidate story | Sources | Rights | Intended channel | Cleared picture | Quotation | Load state |
| --- | --- | --- | --- | --- | --- | --- | --- |
| gehrig-23-grand-slams | Gehrig hit 23 career grand slams, the MLB record until Alex Rodriguez passed it in 2013. | SABR biography https://sabr.org/bioproj/person/lou-gehrig/ ; Baseball-Reference blog https://www.baseball-reference.com/br-blog/2023/12/top-13-players-with-most-grand-slams-in-mlb-history/ | pending | website library; social later | unknown | no | not loaded under this tag |
| gehrig-1932-world-series | In the 1932 World Series the Yankees swept the Cubs. Gehrig hit .529 with 3 home runs and 8 RBI. | SABR biography https://sabr.org/bioproj/person/lou-gehrig/ ; Baseball-Reference player page https://www.baseball-reference.com/players/g/gehrilo01.shtml | pending | website library; social later | unknown | no | batch 002 already loaded tag `gehrig-1932-world-series` as a draft; this ledger does not reload it |
| gehrig-career-world-series | In 34 World Series games Gehrig hit .361 with 10 home runs and 35 RBI. | Hall of Fame https://baseballhall.org/hall-of-famers/gehrig-lou ; Baseball-Reference player page https://www.baseball-reference.com/players/g/gehrilo01.shtml | pending | website library; social later | unknown | no | not loaded under this tag |
| gehrig-four-homers-1932 | On June 3, 1932, at Shibe Park, Gehrig hit four home runs in a 20–13 Yankees win over the Athletics. | SABR biography https://sabr.org/bioproj/person/lou-gehrig/ ; Hall of Fame https://baseballhall.org/discover-more/stories/inside-pitch/lou-gehrig-hits-four-consecutive-home-runs | pending | website library; social later | unknown | no | batch 002 already loaded related tag `gehrig-four-home-runs-june-3-1932`; this ledger does not reload it |
| gehrig-streak-ends-1939-05-02 | On May 2, 1939, in Detroit, Gehrig sat out and the consecutive-games streak ended at 2,130. Babe Dahlgren played first base. | SABR Games Project https://sabr.org/gamesproj/game/may-2-1939-lou-gehrigs-streak-ends-in-detroit/ ; Yankees timeline https://www.mlb.com/yankees/history/timeline-1930s | pending | website library; social later | unknown | no | batch 002 already loaded related tag `gehrig-streak-ends-may-2-1939`; this ledger does not reload it |
| gehrig-al-mvp-1927 | In 1927 Gehrig was named the American League Most Valuable Player. | SABR biography https://sabr.org/bioproj/person/lou-gehrig/ ; Baseball-Reference awards https://www.baseball-reference.com/awards/awards_1927.shtml | pending | website library; social later | unknown | no | batch 002 already loaded related tag `gehrig-1927-mvp-season`; this ledger does not reload it |
| gehrig-als-diagnosis-1939 | In June 1939, after examination at the Mayo Clinic, Gehrig was diagnosed with amyotrophic lateral sclerosis. The Yankees announced the diagnosis on June 21. | Hall of Fame https://baseballhall.org/discover/gehrig-frates-hunter-furthered-als-cause ; MLB.com https://www.mlb.com/news/kansas-city-was-the-last-stop-for-gehrig/c-33224982 | pending | website library; social later | unknown | no | not loaded under this tag |

## Held conflicts

These disagreements stay recorded as conflicts. They are not loaded as agreed facts.

| Conflict | What the sources print | Disposition |
| --- | --- | --- |
| 1923 RBI | Baseball-Reference 8 vs MLB.com 9 | held |
| 1926 RBI | Baseball-Reference and SABR 109 vs MLB.com 112 | held |
| 1927 RBI | Baseball-Reference, SABR, and the MLB.com 75-years article 173 vs BR Bullpen and the MLB.com player page 175 | held |
| 1928 RBI | Baseball-Reference 147 vs MLB.com 142 | held |
| 1929 RBI | Baseball-Reference 125 vs MLB.com 126 | held |
| 1930 RBI | Baseball-Reference 173 vs SABR and MLB.com 174 | held |
| 1931 RBI | Hall of Fame and Baseball-Reference 185 vs SABR, BR Bullpen, Yankees retired-numbers page, and MLB.com 184 | held; this is the 185 vs 184 example named on #6314 |
| 1933 RBI | Baseball-Reference 140 vs MLB.com and SABR 139 | held |
| 1934 RBI | Hall of Fame and Baseball-Reference 166 vs SABR and BR Bullpen 165; MLB.com pages disagree with each other | held |
| Consecutive-games streak start | SABR biography: first start at first base June 2, 1925; SABR journal: streak began June 1, 1925 | held |
| Streak end date | One MLB Lou Gehrig Day note: May 1, 1939; Hall of Fame, SABR, and the Yankees timeline: May 2, 1939 | held |
| World Series titles | Hall of Fame six vs Baseball-Reference 7x | held |

Batch 002 already loaded `gehrig-1931-record-rbi-season`. That later load does not settle the 185 vs 184 conflict in this ledger. The conflict remains held here until Product Authority or a later verified batch records one agreed figure.

## Quotations

No quotation row is listed. A quotation needs three sources and an exact source line before it can become a candidate-story row.

## Out of scope

- No D1 load, no B2 write, no publication, and no rights decision.
- No change under `data/stories/`.
- Later loading of a verified row still follows `docs/how-to/ops/load-a-story-batch.md` and a separate Go.
