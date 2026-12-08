---
Doc Type: Reference
Audience: Human + AI
Authority Level: Canonical Design Specification
Owns: Homepage Friends section contract and integration expectations
Does Not Own: Partner onboarding process; third-party legal approvals
Canonical Reference: /docs/reference/design/home.md
Related issues: #4344, #2859, #5751, #5759
Last Reviewed: 2026-12-08
---

# Homepage Section Spec — Friends of the Fan Club

## Purpose
Define the Friends section on `/` that highlights partner/supporter entities.

## Route / Path
- Host page: `/`
- Section anchor/id: `#friends-of-the-club`

## Section / Component Breakdown
- Section container in home page: `src/app/page.tsx`
- Section component owner: `src/components/FriendsOfFanClub.tsx`
- Styling owner: `src/components/FriendsOfFanClub.module.css`

## Data Dependencies
- Reads posted `friends` rows from `GET /api/friends/list?surface=homepage`.
- API fields include `id`, `name`, `kind`, `blurb`, `detail`, `url`, `photo_url` (#5759).
- Homepage surface omits LouGehrig.com and places The Lou Gehrig Society (`https://www.thelougehrigsociety.org/`) in that partner slot (#4344).
- LouGehrig.com remains a posted Friends row for non-homepage surfaces; its blurb is the legacy Society association text from #5751.
- The Lou Gehrig Society tile blurb is the short nonprofit line from #5759; the full foundation description lives in `detail` and opens only from that tile.
- Must render a deterministic loading and empty fallback state. Static fallback matches the homepage replacement (Society present with blurb + detail; LouGehrig.com absent).

## Auth / Access Expectations
- Publicly visible.
- No member authentication required.

## Key UX / Behavior Notes
- Section title is fixed: “Friends of the Fan Club”.
- Cards/entries remain scannable and consistent with homepage spacing rhythm.
- Tiles with a non-empty `detail` expose a “More about …” control that opens an accessible dialog (Escape and Close dismiss). Tiles without `detail` stay blurb + Visit only (#5759).
