---
Doc Type: Reference
Audience: Human + AI
Authority Level: Supporting
Owns: Current LGFC vendor inventory for architecture and workflow documentation
Does Not Own: Vendor contracts, credentials, runtime configuration, implementation code, or diagram assets
Canonical Reference: /docs/reference/architecture/vendor-inventory.md
Related Issues: #5619, #5499, #4442, #4416, #4430, #4399, #4165, #4173, #4074, #4749, #5114, #5116, #5370
Last Reviewed: 2026-12-02
---

# LGFC Vendor Inventory

## Purpose

This document records the current LGFC vendor inventory for architecture discussions, workflow documentation, and future diagram accuracy.

It gives maintainers and AI agents a single reference for which vendors are active, which vendor roles are current, and which available vendors remain future or inactive.

## Scope

This reference covers LGFC vendors and vendor-adjacent services currently used or explicitly available for future use.

It does not define vendor contracts, credentials, implementation code, runtime configuration, procurement decisions, or any diagram asset file.

## Current known truth

The LGFC ecosystem currently uses vendors across design, development, repository operations, PR review, repository analysis, hosting, storage, email, website integrations, fundraising, merchandise, and social platforms.

Zapier is the chosen candidate for social cross-posting (#4416, 2026-10-27). It is not activated. No paid activation is approved. The monthly cost ceiling is still open; Bill decides it by 2026-11-06. Until it is activated, show Zapier as future or inactive in architecture diagrams. Credentials stay out of the repository.

Givebutter is the fundraising vendor. The 2027 campaign is peer-to-peer, and peer-to-peer is enabled (#4415). The campaign and auction are drafts and stay unpublished until the Live Like Lou Foundation approves. LGFC keeps zero donor or user information from Givebutter (#4139).

Public social accounts in scope (#4416): Facebook page `LouGehrigFanClub`, Instagram `@lougehrigfanclub`, X `@gehrigfanclub`, and Pinterest `lougehrigfanclub`. The private Facebook group is manual unless the chosen tool can reach it.

Agent and role-holder status follows `docs/governance/AGENT-TEAM.md`, which is the only place that maps roles to members. This inventory records which vendors are in use, not who holds a role.

## Intended final state

This document should remain the current vendor source for LGFC architecture and workflow documentation.

If a vendor is added, removed, activated, retired, or reclassified, this document should be updated before dependent architecture diagrams or workflow docs are updated.

## Design, Development, and Repository Operations

In use (role holders and repository vendors, per `docs/governance/AGENT-TEAM.md`):

- Anthropic (Claude Code)
- Cursor
- Grok Bot (Documentation maintenance role only through the Cursor subscription; documentation-only pull requests; claim `agent:grok-bot`; #5370 / #5391)
- GitHub
- GitHub Copilot (pull request review only)

Occasional or assigned only (not durable role holders until Product Authority records a remit):

- Grok (AI Agent; separate LGFC team member; claim `agent:grok`; works Issues and pull requests when Product Authority assigns them; remit not yet packaged — #5391)
- Jules (implementation only when explicitly assigned)

Research, monitoring and evaluation:

- Gemini (research and repository monitoring and reporting; read-only unless separately authorized)
- CloudflareAI (evaluation and support under recorded access)

Retired, not in use: the OpenAI-based members ChatGPT, Work and Codex ChatBot (#4074, #4165, #4173) and Devin (#4399). Historical records that name them are not rewritten.

## PR Reviewers

- Cubic
- GitHub Copilot

## Gate Checks and Repository Analysis

- Semgrep
- Deepwiki

## Repository Wiki

- Cubic

## Hosting, Storage, Email, Website Integrations, and Social Platforms

- Cloudflare
- Backblaze B2
- Apple (email address masking only; no mailbox or routing)
- MailChannels
- Elfsight
- Givebutter
- Bonfire
- Facebook
- Instagram
- Pinterest
- X (Twitter)

## Vendor notes

- **Elfsight** (homepage social wall): free plan. When the plan's views limit is reached the widget cannot show posts, and after 15 seconds the homepage `SocialWall` shows its own fallback panel with direct links to the club's Facebook, Instagram, X and Pinterest accounts (`src/components/SocialWall.tsx`, `src/lib/socialFallbacks.ts`). Product Authority, 2026-11-06 (#5114): this is the accepted behavior. Visitors still see content and can reach the accounts, so no monitor is added for the widget. Elfsight's boot endpoint (`https://core.service.elfsight.com/p/boot/?page=<page>&w=<widget id>`) answers HTTP 200 either way and states the real condition in its body: `"reason":"APP_VIEWS_LIMIT_REACHED"` when the plan limit is hit (observed 2026-11-06), `WIDGET_DISABLED` for an unknown widget. Each time a visitor's browser shows the fallback, the site logs one row in D1 `social_wall_events` (time, Elfsight's reason, widget id; nothing about the visitor, #5116). `social_wall_monthly` summarizes it by month and reason: the first row of a month with `APP_VIEWS_LIMIT_REACHED` is the day the limit was reached, and the count is how many fallbacks followed. Use that data to decide when to revisit a paid Elfsight plan. Adding a paid plan is a Product Authority decision.

## Future / Available Vendors

- Zapier — chosen candidate for social cross-posting, not activated, and not in use.

## Cost principle (Product Authority, 2026-11-23, #5499)

The site is run by an individual at his own expense, earns no money and is not monetized (#4368). The rule for every vendor and service:

1. **Zero cost where a free option exists.** A paid service is used only where no free version exists.
2. **No agent adds a paid service, upgrades a plan or turns on a usage-based charge** without Product Authority's explicit Go. A cost commitment is already a protected stop (`docs/governance/AGENT-TEAM.md`).
3. **A service that is free today but can bill for usage needs a spending cap or an alert,** recorded in the asset register (`docs/reference/platform/lgfc-asset-register.md`), because growth in site use must never become an uncapped personal cost. Examples to keep capped or watched: Cloudflare, Backblaze B2, MailChannels.
4. **Anything a vendor or rights holder asks that implies a fee, minimum or indemnity** is reported to Product Authority and not accepted by an agent.

An audit of every register row against this rule has not been done yet; it is proposed to Product Authority.

## Notes

- Owners, environments, dependencies, monitors, and reconciliation dates for these vendors' assets are recorded in `docs/reference/platform/lgfc-asset-register.md` (#4535).
- This document lists LGFC vendors in use and one available future automation vendor. Vendors in the Gate Checks, Repository Wiki, and Hosting sections were not re-verified on 2026-10-09; the agent, reviewer, Zapier and Givebutter entries were.
- Bonfire is the LGFC store vendor.
- Domains (Product Authority, 2026-12-02, #5619): `lougehrigfanclub.com` is the site (3-year registration, expires 2030-12-02) and `lougehrigfanclub.org` is a redirect-only domain (renews annually, December 2); both are on Cloudflare Registrar and Cloudflare DNS. The DNS design is in `docs/reference/platform/CLOUDFLARE.md` and the expiry dates are in `docs/reference/platform/lgfc-asset-register.md`.
- Inbound club mail (confirmed by Product Authority, 2026-10-21, #4757): mail to the club addresses reaches Cloudflare Email Routing (the domain's MX records), whose routing rules forward `admin@`, `support@` and `test@` on `lougehrigfanclub.com` to the club's mailbox; the catch-all rule drops mail to any other address. `test@` stays configured for email testing in parallel with the production addresses. Apple provides email address masking only, with no mailbox or routing role. Member replies to join email go to `admin@lougehrigfanclub.com` and take this path. Copyright permission requests and replies do not use the club addresses published on the website: they go through Product Authority's own mailbox (#4749).
- MailChannels is used for outbound transactional email delivery. Website email is sent from `admin@lougehrigfanclub.com` or `support@lougehrigfanclub.com` (#4751).
- Zapier must be shown as future or inactive in architecture diagrams until it is activated. No paid activation is approved, and the monthly cost ceiling is still open (#4416).
