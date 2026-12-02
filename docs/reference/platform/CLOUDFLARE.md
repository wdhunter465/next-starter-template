---
Doc Type: Reference
Audience: Human + AI
Authority Level: Controlled
Owns: Cloudflare Pages and D1 resource inventory facts as a supporting specification
Does Not Own: Platform and Environment Domain Policy; delivery approval; incident response playbooks
Canonical Reference: /docs/governance/PLATFORM-AND-ENVIRONMENT.md
Related Issues: #2688, #3355, #3357, #3268, #4534, #4537, #4542, #5619
Last Reviewed: 2026-12-02
---

# CLOUDFLARE — Resource Inventory (LGFC)

This document is the **supporting Cloudflare resource inventory** under the Platform and Environment Domain Policy (`docs/governance/PLATFORM-AND-ENVIRONMENT.md`).

It captures what currently exists in Cloudflare for the LGFC deployment (design + resource inventory only).

This file is **not** a Domain Policy co-owner. Conflicts with domain policy, Product Authority decisions, or other supporting specs resolve through `docs/governance/PLATFORM-AND-ENVIRONMENT.md`.

---

## Cloudflare Pages

**Project:** `next-starter-template`  
**Connected repo:** `wdhunter465/next-starter-template`  
**Production branch:** `main`  
**Automatic deployments:** enabled  
**Domains:**  
- `next-starter-template-6yr.pages.dev`  
- `www.lougehrigfanclub.com`

**Domain health (HTTP check, 2026-10-10 ~18:31 UTC, `curl -s -o /dev/null -w '%{http_code}'`):**

| Host | Result |
| --- | --- |
| `https://www.lougehrigfanclub.com/` | 200, served by Cloudflare |
| `https://next-starter-template-6yr.pages.dev/` | 200, served by Cloudflare |
| `http://lougehrigfanclub.com/` | 301 to `https://lougehrigfanclub.com/` |
| `https://lougehrigfanclub.com/` | 301 to `https://www.lougehrigfanclub.com/` (2026-10-13). It was 522 on 2026-10-10 because the apex was a proxied placeholder record with no redirect; a dashboard Redirect Rule added 2026-10-12 fixed it (#4542). The rule is dashboard-owned, not in the repo. |

---

## Cloudflare D1 (SQLite)

**Token:** GitHub reaches Cloudflare through the API token `lgfc-lite-token`. Do not change it; see `docs/reference/platform/lgfc-lite-token.md`.  
**Production database name:** `lgfc_lite`  
**Production database UUID:** `22d0dc3e-ad34-43af-8e6a-2063df1a1e04`  

**Development/Preview database name:** `lgfc-litedev`  
**Development/Preview database UUID:** `35232809-b4c1-4df9-9f39-2f178b13c378`  

Binding name remains `DB` in both environments; physical database is selected by Pages environment / `wrangler.toml` (`docs/how-to/operations/bind-pages-preview-d1-dev.md`, #3357).

**Production database inventory (as shown in D1 Studio sidebar, 2026-08-11; not re-enumerated 2026-10-10):**

This list is incomplete. Later migrations add tables not shown here (for example `content_items`, `rights_evidence`, `sources`, `content_inventory`). Until the next live listing (#4537), `migrations/` is authoritative for the table set.

- `admin_team_worklist`
- `content_blocks`
- `content_revisions`
- `d1_migrations`
- `discussions`
- `events`
- `faq_entries`
- `footer_quotes`
- `friends`
- `join_email_log`
- `join_requests`
- `join_verifications`
- `library_entries`
- `login_attempts`
- `media_assets`
- `member_sessions`
- `members`
- `membership_card_content`
- `milestones`
- `page_content`
- `page_content_history`
- `photos`
- `reports`
- `sqlite_sequence`
- `v_page_content_live`
- `weekly_matchups`
- `weekly_votes`
- `welcome_email_content`

**Notes about the inventory list**
- The UI also shows internal SQLite objects (example: `sqlite_sequence`) and at least one view (`v_page_content_live`), in addition to normal tables.

---

**Production database health (2026-10-10):** the scheduled read-only export in `ops-d1-backup-scheduled-daily-3268.yml` succeeded at 09:07 UTC (45,027,457 bytes; report on #3268), which proves `lgfc_lite` exists and is readable with the repository credentials.

---

## Cloudflare R2

**Bucket:** `lgfc-d1-backups`  
**Purpose:** daily `lgfc_lite` exports with a SHA-256 checksum sidecar (#3268)  
**Object key pattern:** `d1-backups/lgfc_lite/<timestamp>/backup.sql`  
**Evidence:** the 2026-10-10 09:07 UTC run uploaded, re-downloaded, and re-hashed the backup with an exact checksum match. The quarterly restore drill (`ops-d1-backup-scheduled-quarterly-drill-3268.yml`) last succeeded 2026-10-01.  
**Credentials (names only):** `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`

---

## Rate limiting / WAF

Dashboard-owned; not declared in `wrangler.toml`. `functions/api/_middleware.ts` uses `env.API_RATE_LIMITER` when present (`docs/how-to/website/api-rate-limiting.md`). Not verified live on 2026-10-10.

---

## Domains and DNS design (2026-12-02, #5619)

Both domains are registered with Cloudflare Registrar and their zones are on the free plan in the one Cloudflare account. `lougehrigfanclub.com` is the site. `lougehrigfanclub.org` (added 2026-12-02) is a redirect-only domain: it serves no content and sends no mail. Registration expiry, term and cost are in `docs/reference/platform/lgfc-asset-register.md` (`cf:registrar:*` rows).

| Host | Record | Value | Proxied | Purpose |
| --- | --- | --- | --- | --- |
| `lougehrigfanclub.com` | A | `192.0.2.1` | yes | Placeholder that carries the redirect to `www` |
| `www.lougehrigfanclub.com` | CNAME | `next-starter-template-6yr.pages.dev` | yes | The site (Pages custom domain) |
| `lougehrigfanclub.com` | MX, TXT | Cloudflare Email Routing (3 MX); SPF, DKIM, DMARC (`p=none`), MailChannels, Google site verification | no | Club mail |
| `lougehrigfanclub.org` | A | `192.0.2.1` | yes | Placeholder that carries the redirect |
| `www.lougehrigfanclub.org` | CNAME | `next-starter-template-6yr.pages.dev` | yes | Matches `.com` `www`; the redirect answers before Pages |
| `lougehrigfanclub.org` | MX | `.` (null MX, priority 0) | no | Domain accepts no mail |
| `lougehrigfanclub.org` | TXT | `v=spf1 -all` | no | Domain sends no mail |
| `_dmarc.lougehrigfanclub.org` | TXT | `v=DMARC1; p=reject; adkim=s; aspf=s` | no | Rejects spoofed mail |

Redirects:

- `.com` apex to `https://www.lougehrigfanclub.com/`: dashboard redirect rule (2026-10-12, #4542).
- `.org` apex and `www.lougehrigfanclub.org`: one Cloudflare redirect ruleset (phase `http_request_dynamic_redirect`) on the `.org` zone, one rule on host `lougehrigfanclub.org` or `www.lougehrigfanclub.org`, 301 to `https://www.lougehrigfanclub.com` plus the request path, query string preserved (Product Authority Go, 2026-12-02, #5619).

Rules for changes: a DNS or redirect change is a Production write and needs an explicit Go and a source Issue (`docs/ops/ai/CLAUDE-CODE-RULES.md`, Cloudflare). `.org` email routing is not set up; adding it replaces the null MX, SPF and DMARC records above and needs its own Issue. The daily watch (`docs/how-to/ops/cert-dns-watch.md`) checks the certificates and the three redirects.

Rollback for `.org`: delete the five records above and the redirect ruleset in the `.org` zone.

## Reconciliation status (2026-10-13)

A read-only listing of the Cloudflare account on 2026-10-13 (Product Authority's admin access, list calls only) confirmed:

- D1: `lgfc_lite` (`22d0dc3e-ad34-43af-8e6a-2063df1a1e04`) and `lgfc-litedev` (`35232809-b4c1-4df9-9f39-2f178b13c378`), matching the sections above.
- R2: one bucket, `lgfc-d1-backups`.
- KV: no namespaces.
- Workers: one, `lgfc-agent-eval`, a temporary Worker from the abandoned Cloudflare AI agent evaluation (created 2026-08-22). Product plans to re-evaluate Cloudflare AI in 2027 (#3635). It is recorded in the asset register as `retired`; removing it is a Product decision.

**Pages and DNS verified 2026-11-07** from the Cloudflare dashboard, on Product Authority's screenshots (read-only; nothing changed):

- Workers & Pages lists two items. Pages project `next-starter-template` (default domain `next-starter-template-6yr.pages.dev`, connected to `wdhunter465/next-starter-template`; last deployment the merge of PR #5127) and the Worker `lgfc-agent-eval` (created about two months earlier), matching the Workers entry above. There is no other Pages project.
- The project's Custom domains tab lists one domain, `www.lougehrigfanclub.com` (Active, SSL enabled). The apex has no Pages custom domain.
- The `lougehrigfanclub.com` zone (plan: free) holds 10 of 200 DNS records: the apex `A` placeholder `192.0.2.1` (proxied; it only carries the dashboard redirect to `www`), the proxied `www` `CNAME` to the Pages project, three Cloudflare Email Routing `MX` records, and `TXT` records for DKIM, DMARC (`p=none`), Google site verification, SPF and MailChannels (`_mailchannels`).
- The names `lgfc_lite` and `lgfc-lite-token` are the D1 database and the GitHub API token. They are not the Pages project name.

The asset register is `docs/reference/platform/lgfc-asset-register.md`.

---

## Cloudflare platform areas visible in the account UI (not enumerated here)

- Workers & Pages  
- D1 SQL database  
