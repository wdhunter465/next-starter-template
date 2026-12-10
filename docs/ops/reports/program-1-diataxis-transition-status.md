---
Doc Type: Reference
Audience: Human + AI
Authority Level: Controlled
Owns: Program 1 DIATAXIS transition status, quadrant health snapshot, header enforcement gaps, legacy path disposition, and split-authority recommendations
Does Not Own: Legacy file moves, deletions, full #1132 migration execution, or GitHub issue state changes
Canonical Reference: /docs/reference/DIATAXIS-MAPPING.md
Related Issues: #1342, #1335, #1132, #1134, #5793, #5899
Last Reviewed: 2026-12-10
---

# Program 1 DIATAXIS Transition Status

## Purpose

Record Program 1 Task 004 (`#1342`) DIATAXIS transition **status** on `main` as of
2026-12-10 (counts refreshed under `#5899`; original Phase 1 closeout was 2026-06-05).
This report summarizes quadrant health, header enforcement gaps, and
legacy path disposition. It does **not** execute migration work.

## Boundary Statement

This task is **status-only**.

- Full legacy migration, retirement, and manifest execution remain **deferred to
  Program 3** (`#1132` documentation-remediation workstream) unless explicitly
  promoted by the program owner.
- No legacy folders are deleted or moved by this report.
- Agents must treat DIATAXIS paths as current authority per
  `/docs/ops/pmo/diataxis-legacy-retirement-policy.md`.

## Scope

This document owns:

- DIATAXIS quadrant health snapshot
- Header enforcement gap disclosure
- Legacy root disposition (`ops/ai/`, `governance/ai/`, `PROMPTS/`, split trackers)
- Recommended canonical targets for split agent authority paths

This document does not own:

- Individual legacy file migration PRs (Program 3)
- Post-merge DIATAXIS validation workflow behavior
- `#1132` child issue creation or closure

## Assessment Baseline

| Source | Role |
|---|---|
| Program 1 plan | `docs/ops/implementation-plans/program-1-phase1-wrapup-rollout.md` Task 004 |
| Mapping table | `docs/reference/DIATAXIS-MAPPING.md` |
| Transition project | `docs/ops/projects/DIATAXIS-TRANSITION.md` |
| Legacy retirement policy | `docs/ops/pmo/diataxis-legacy-retirement-policy.md` |
| `#1132` gap analysis | `docs/reference/documentation-gap-analysis-1132.md` |
| `#1132` migration matrix | `docs/reference/legacy-to-diataxis-migration-matrix-1132.md` |

## Quadrant Health

Assessment date: **2026-12-10** (refresh `#5899`). June 2026 Phase 1 baseline counts are
struck only by replacement below; structural conclusions are unchanged.

| DIATAXIS quadrant | `.md` file count (recursive) | Health |
|---|---:|---|
| `docs/tutorials/` | 6 | Scaffold present; learning paths exist but are not exhaustive |
| `docs/how-to/` | 115 | Active execution surface; Cursor/Claude how-tos and ops runbooks |
| `docs/reference/` | 187 | Primary facts layer; CI and website as-built reconciliations present |
| `docs/explanation/` | 40 | Rationale layer populated for CI, PMO, DIATAXIS lifecycle |
| `docs/governance/` | 42 | Standards and folder authority enforced |
| `docs/ops/` | 339 | Trackers, plans, PMO registry, agent rules under `docs/ops/ai/` |
| **Total under `docs/`** | **759** | Skeleton enforced; volume grew since Phase 1; mapping table still populated |

Supporting checks on `main` (2026-12-10 refresh):

| Check | Result |
|---|---|
| `node scripts/ci/diataxis_folder_audit.mjs` | PASS — no folder hygiene defects detected |
| `docs/reference/DIATAXIS-MAPPING.md` | Populated — legacy root rows remain |
| Legacy live roots | Still present — disposition recorded below; execution deferred (`#1132` / `#4856`) |

Quadrant health remains **structurally sound**. Remaining work is row-level
legacy retirement and `#1132` / `#4856` package completion, not structural DIATAXIS absence.

## Header Enforcement Gaps

Repo-wide header enforcement runs via `./scripts/ci/docs_check_headers.sh .`.

| Gap | Disposition |
|---|---|
| `docs/templates/ai-build-issue-template.md` missing required YAML header fence | **Pre-existing, out of scope** for Task 004. Disclose only; do not fix in this PR. |
| Legacy root `PROMPTS/*.md` (4 of 5 files) | Missing canonical header block. Deferred Program 3; routed in mapping table. |
| Legacy root `ops/ai/` and `governance/ai/` | Headers present but paths remain transitional; canonical targets under `docs/ops/ai/` and future `docs/governance/standards/` win on conflict. |
| Changed files in this task | Must pass per-file header checks before PR |

Standard disclosure when repo-wide check fails only on the template above:

```text
Repo-wide validation failed due to pre-existing out-of-scope file:
docs/templates/ai-build-issue-template.md
Changed-file validation passed.
```

## Legacy Path Disposition

Snapshot **2026-12-10** (refresh `#5899`). Repo-root `ops/ai/`, `governance/ai/`,
`docs/governance/ai/`, and `PROMPTS/` are **absent** on current `main` (archived or
removed since the June 2026 baseline). Retired product pointers still live under
`docs/ops/ai/` (proposal `#5900`).

| Legacy root | Live files (approx.) | DIATAXIS status | Program disposition |
|---|---:|---|---|
| `docs/ops/ai/` | 12 | **Active** (canonical agent rules live here) | Retain active product pointers; archive retired ones only after PA (`#5900`) |
| `ops/ai/` | 0 | **Gone from tree** | Superseded copy: `docs/archive/superseded/ops/ai/CROSS-AGENT-OPERATING-RULES.md` |
| `governance/ai/` | 0 | **Gone from tree** | Historical path retired from live tree |
| `docs/governance/ai/` | 0 | **Gone from tree** | Historical path retired from live tree |
| `PROMPTS/` | 0 | **Gone from tree** | Route remains `docs/ops/ai/*-RULES.md` and `docs/how-to/cursor/` |
| Split trackers (website queue) | 2 primary | **Retain with routing** | Ops truth → `docs/reference/website/lgfc-website-as-built-reconciliation.md` |

See `docs/reference/DIATAXIS-MAPPING.md` for the authoritative row-level mapping table.

## Split Agent Authority — Recommended Canonical Targets

When legacy and DIATAXIS paths disagree, agents must use **one canonical target per
topic** below until Program 3 migration PRs retire the legacy live paths.

| Topic | Recommended canonical target | Legacy paths to ignore for authority |
|---|---|---|
| Shared agent law | `docs/ops/ai/SHARED-AGENT-RULES.md` | `PROMPTS/*-Rules.md` summaries |
| Detailed execution rules | `docs/ops/ai/CORE-RULES.md` | ad-hoc prompt fragments |
| Tool-specific agent rules | `docs/ops/ai/{CHATGPT,CURSOR,CODEX,COPILOT,DEVIN}-RULES.md` | `PROMPTS/Cursor-Rules.md`, `PROMPTS/Codex-Rules.md` |
| Cross-agent handoff contract | `docs/archive/superseded/ops/ai/CROSS-AGENT-OPERATING-RULES.md` *(target; file migration deferred)* | `ops/ai/CROSS-AGENT-OPERATING-RULES.md` |
| Long-form agent governance | `docs/governance/standards/agent-governance.md` *(target; file creation deferred)* | `governance/ai/AGENT-GOVERNANCE.md` |
| Cursor program execution | `docs/reference/pmo/lgfc-cursor-execution-contract.md` | launch prompts under `PROMPTS/` |
| Cursor task procedures | `docs/how-to/cursor/run-program-task.md` | `PROMPTS/Cursor-Launch-Prompt.md` |

**Primary recommendation:** consolidate split agent authority under
`docs/ops/ai/SHARED-AGENT-RULES.md` as the single shared-law entry point, with
tool-specific rules in sibling `docs/ops/ai/*-RULES.md` files. Cross-agent and
long-form governance documents should migrate into that tree (ops) or
`docs/governance/standards/` (governance) in Program 3 — not remain duplicated at
repo-root `ops/ai/` and `governance/ai/`.

## Split Tracker Disposition

Website and implementation tracking currently spans ops trackers and reference maps.
Task 003 established non-authority banners on stale tracker claims.

| Tracker / map | Role | Canonical target for ops decisions |
|---|---|---|
| `docs/ops/trackers/IMPLEMENTATION-WORKLIST_Master.md` | Master worklist | **Retain** — canonical ops tracker for cross-project worklist state |
| `docs/ops/trackers/LGFC-WEBSITE-IMPLEMENTATION-QUEUE-NORMALIZATION.md` | Website queue snapshot | **Route** — use `docs/reference/website/lgfc-website-as-built-reconciliation.md` + GitHub issues |
| `docs/reference/lgfc-implementation-coverage-map.md` | Surface-to-authority map | **Retain** — reference-only; non-authoritative for ops queue state |
| `docs/ops/trackers/THREAD-LOG_Master.md` | Historical thread log | **Retain** — historical context only |
| `docs/ops/trackers/LGFC-REPO-RECOVERY-AND-IMPLEMENTATION_PLAN.md` | Recovery-era plan | **Deferred Program 3** — archive candidate after manifest row |

## Program 3 Handoff

Items explicitly deferred (not blockers for Program 1 Task 004 closeout):

1. Move `ops/ai/CROSS-AGENT-OPERATING-RULES.md` into `docs/ops/ai/`
2. Author `docs/governance/standards/agent-governance.md` and retire `governance/ai/AGENT-GOVERNANCE.md`
3. Retire or archive `PROMPTS/` after manifest rows
4. Execute `#1132` migration matrix rows and append `docs/archive/MIGRATION-MANIFEST.md`
5. Fix pre-existing header gap in `docs/templates/ai-build-issue-template.md` under a separate scoped task

## Related Documents

| Document | Role |
|---|---|
| `docs/reference/DIATAXIS-MAPPING.md` | Authoritative legacy → DIATAXIS mapping table |
| `docs/ops/projects/DIATAXIS-TRANSITION.md` | Transition project scope and worklist |
| `docs/reference/documentation-gap-analysis-1132.md` | `#1132` gap matrix (DIATAXIS row updated) |
| `docs/reference/legacy-to-diataxis-migration-matrix-1132.md` | Migration evaluation rules |
| `docs/ops/pmo/program-registry.md` | Program 3 owns full migration execution |
