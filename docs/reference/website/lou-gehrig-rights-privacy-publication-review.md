---
Doc Type: Reference
Audience: LGFC operators, editors, and Product Authority
Authority Level: Controlled
Owns: Clearance states, public-domain review, privacy review, excerpt/summary treatment, and no-publish conditions
Does Not Own: Legal conclusions, runtime enforcement, or public publication
Canonical Reference: /docs/ops/pmo/lou-gehrig-content-collection-expansion-readiness.md
Related issues: #1738, #1742, #1741, #4524, #4727, #5467, #5495, #5496, #5497, #5774, #5784
Last Reviewed: 2026-12-09
---

# Lou Gehrig Rights, Privacy, and Publication Review Model

## Purpose

Define operator review workflow for rights clearance, copyright assessment,
privacy review, excerpt/summary treatment, and conditions that block publication.

This is an operator review workflow, not legal advice. Product Authority retains final
authority on ambiguous cases.

## Clearance states

| Rights status | Meaning | Public use |
| --- | --- | --- |
| `unknown` | Not yet assessed | Block public use |
| `public-domain-candidate` | Likely PD; needs confirmation | Reference only until confirmed |
| `permission-needed` | Rights holder approval required | Block public use |
| `permission-granted` | Documented approval | Allowed per license terms |
| `owned` | LGFC owns or created | Allowed with credit |
| `fee-required` | Source or owner wants payment or a license fee | Must not use; record and flag only |
| `link-only` | Retired 2026-10-10 | Not an admission state; see Collection versus admission |
| `rejected` | Rights unacceptable | Must not use |

## Collection versus admission (Product Authority, 2026-10-10)

Search collects the URL and provenance record for everything it finds, whatever
its rights. Collection decides nothing about relevance or use. The content
evaluation process in the repository decides what is relevant and what is
admitted into the B2 and D1 libraries.

Admission and website display are hosted-only. LGFC admits only content it can
host and display on its own site: members stay on the LGFC website, and content
must not open new tabs or switch the site the member is viewing. A source URL may
appear in the credit line as a citation but is never the content. A found item
that cannot be hosted stays as a collection record and is held for permission or
rejected; it is not converted into a link on the site. Existing `link-only` rows
move to `permission-needed` or `rejected`.

## B2 photo display decision (Product Authority, 2026-11-23, #5467)

As of 2026-11-23 every photo in B2 (every row of the `photos` table) is used on the
website and in social media posts, whether or not a rights review is recorded. The
purpose is to stress-test the design before the January 2027 production launch. The
decision is permanent pending contrary responses from rights holders. It supersedes
the earlier practice of holding unknown-rights B2 photos, including the statement
made to CMG Worldwide on 2026-11-03.

- **Public:** a photo is served unless its `rights_status` is `blocked` or
  `copyright_restricted`. Unreviewed photos are served.
- **Removal on request stays.** When a rights holder denies, revokes or asks for
  removal, set the photo's `rights_status` to `blocked`. It disappears from every
  public surface at once, and the daily B2 to D1 reconcile will not re-clear it. A
  revocation remains an Operations interrupt (`ops:priority:1`).
- **Takedown steps (#5471).** Sign in as admin, open **Admin > Photos (Block/Restore)**
  (`/admin/photos`), find the photo (the **Blocked / restricted** filter shows what is already
  withheld), type the reason (for example, who asked and when) and press **Block photo**. The
  photo leaves the public photo pages, search, Club Home and the social image route at once.
  The page records `rights_status = 'blocked'`, your email and the date in `reviewed_by`,
  `reviewed_at` and `rights_notes`. **Restore photo** moves a `blocked` photo back to
  `unreviewed` when a request is withdrawn; it cannot lift a `copyright_restricted` photo.
  Cached copies already shared on social platforms are not recalled by this control.
- **Not changed:** member-submitted photos (`media_assets`) still go through member
  submission review, and the Weekly Matchup curation flag `is_matchup_eligible` still
  applies. `rights_hold` and `publication_eligible` are still recorded as review
  history but no longer decide public display.
- **The clearance table above and "The simple rule" below still govern collected
  content items** (`content_items`), which is a separate pipeline from B2 photos.
- **Counsel review** of the CMG, MLB and Yankees threads is not decided here.

## Rights risk controls (Product Authority, 2026-11-23, #5495)

The site is run by an individual at zero cost, with no organisation behind it, and is not monetized (decision on #4368). Since #5467 every B2 photo is public unless blocked. An infringement claim from a photographer, agency or publisher would fall on the operator personally, and a rights holder's permission (for example CMG's, which covers the estate's name and likeness, not third-party photographs or text) does not remove that. These three controls are how the design limits that exposure. They are requirements, not suggestions.

| # | Control | Rule | State on 2026-11-23 |
| --- | --- | --- | --- |
| 1 | **Remove fast** | A valid rights request is acted on promptly, as the operator's time allows: a photo is blocked on the Photos (Block/Restore) page. **There is no committed or published response time or service level** (Product Authority, 2026-11-23: the site is hosted and run at the operator's own expense with no compensation, so no service level is promised to anyone). Blocking is suppression, not deletion, and is reversible on the same page. | The act is built (#5471). The intake is not (#5496). |
| 2 | **Log every request** | Every request is recorded with: date received, requester organisation, the item, the type (removal, permission offer, credit correction, question), the action taken (blocked, credit fixed, declined, referred), the date answered and who acted. **"No action" is an outcome and is recorded too.** The record holds no personal names, addresses or message bodies; the full message stays in the mailbox (the repository is public). The record is append-only. Blocking from the admin page attaches to the request record. | Designed 2026-08-04 (#2919 finding F5: fields `suppression_reason` and `takedown_request_source`, internal admin workflow, intake kept at `/contact`) and **never built** (#5496). Today the block action records who, when and why in the photo row, but not the request. |
| 3 | **Prefer cleared images** | When a surface chooses one photo, it takes the best rights status available, in this order: `permission_granted` (includes club-owned and permitted), then `public_domain_candidate`, then `unreviewed`, `unknown`, `permission_needed` and `permission_requested`. `blocked` and `copyright_restricted` are never chosen. A lower rank is used only when nothing higher fits the surface, so no surface runs dry. Public photo lists and galleries still show every photo that is not blocked. | **Not in the design before this record** (#5497). |

### Statements about rights practice must match the live site

What the operator tells a rights holder, the public or a reviewer about how photos are handled has to be true on the day it is said. The statement made to CMG on 2026-11-03 (unknown-rights items are held) stopped being true on 2026-11-23 (#5467). Do not claim that all sources are tagged and credited, or that unreviewed items are held, unless the live site does that. Describe what is true: items are shown with their source where known, and any item is removed promptly on request.

### Build order

1. #5496: Contact topic, request record, admin view. Needs a D1 migration, which needs its own Go, applied on Development first.
2. #5497: one shared rank function, applied to Club Home, the social edition plan, the Weekly Matchup pool order and story picture matching. No migration.

### Decisions already made (Product Authority, 2026-11-23)

- No committed or published response time or service level, to CMG or anyone else.
- If a rights holder objects to the Store, the Store is closed.

### Decisions still needed from Product Authority

- A Go for the request-record migration.
- The public wording of the Contact topic.

## The simple rule (Product Authority, 2026-10-10)

Every found item ends in one of two outcomes:

- **Use:** free use or permission received. The item is added to the LGFC library
  and used on the website with its source cited.
- **Do not use:** no permission (denied, fee required, or rights retained with no
  grant). The item is noted in the library so a later search does not add it
  again, and it is never used on the website.

### Pending permission and use (Product Authority, 2026-12-09, #5774)

This subsection **supersedes** the earlier reading that pending or unanswered
permission meant a single silent “unused” state with no further structure.

**Proposed two-column model (Product Authority on #5774; final protected wording
awaits Product Authority confirmation before operators treat this as locked):**

| Column 1 (written permission) | Column 2 (interim / use status) | Outcome |
| --- | --- | --- |
| granted | granted | use |
| granted | pending | do not use (under review; may be revoked) |
| granted | denied | do not use |
| denied | granted | use (change underway; paperwork pending) |
| denied | pending | do not use (negotiating) |
| denied | denied | do not use; remove from published |
| pending | granted | use (verbal / interim; written pending) |
| pending | pending | **do not use** (negotiating) |
| pending | denied | do not use; remove from published |

Defaults (Product Authority on #5774, later comments):

- **New records:** pending / pending → **do not use**.
- **Existing inventory already in use:** pending / granted until reviewed.
- **LGFC-owned:** granted / granted.
- **Approved use channel:** `ALL` / `Website Only` / `Social Only` (Eig = Website Only).
- **Owner link** on each record (`Multi` = lowest common denominator across owners).
- **Start/end dates** with notes; **revocation** applies forward from a stated date.
- **Minor flag** for records that identify a minor.
- **Dated usage log** with platform post id or link; **removal of published records**
  is required (#5795 / PR #5796).

Planning may proceed without waiting for every written grant, but **publication
and public use follow the nine-row table** (not “pending alone = publish”). Prefer
LGFC-owned content first. Stakeholder channel conditions still bind (Eig:
website only, no social — #5226). Editorial approval is **not** lifted by #5774
(see No-publish conditions). Master authority design: #5785 / #5786.

Denied, fee-required, and revoked outcomes remain “do not use.”

## Audit record (Product Authority, 2026-10-10)

An auditor must be able to see what LGFC knew at the moment of each decision and
how LGFC arrived at it. The flow is: search, record the finding as **not
permitted**, evaluate permissions, set the outcome, and record what the decision
was based on.

**Default.** Every newly found item is recorded as `not_permitted` with
evaluation `pending`, which maps to the two-column default **pending / pending =
do not use** until an admin sets column 2 (or both columns) per the table above.
The inventory permission gate (`CONTENT_PERMISSION_GATE_ENABLED`) remains off
until its own Go (#4569). Existing inventory and LGFC-owned defaults follow the
Pending permission subsection.

**Columns on the content record**

| Column | Holds |
| --- | --- |
| `origin_url` | Where the content was found |
| `found_at`, `found_by_run` | Date and time found, and the search run that found it |
| `origin_usage_statement` | The origin's usage or license statement, verbatim |
| `origin_usage_captured_at` | When that statement was captured (statements change over time) |
| `origin_usage_snapshot_ref` | Stored copy or hash of the statement and page as captured |
| `lgfc_outcome` | `permitted` or `not_permitted` (default `not_permitted`) |
| `outcome_basis` | Why: `origin_statement`, `email_permission`, `email_denial`, `no_response`, `fee_required`, `public_domain`, `manual_lgfc_decision` |
| `outcome_set_at`, `outcome_set_by` | When and who (person or named automation) |
| `permission_request_status` | `not_needed`, `not_sent`, `sent`, `follow_up_sent`, `reply_received`, `closed` |
| `request_sent_at`, `reply_received_at` | Email dates |
| `permission_exchange_id` | Link to the archived exchange (messages, addresses, bodies, attachments) |

**Append-only decision history.** Each evaluation step is a new event and is
never overwritten: event time, actor, from-outcome, to-outcome, basis, notes,
and references to the evidence used (origin statement snapshot, email message,
manual decision note). A correction adds a new event. The outcome as of any past
date can be rebuilt from the history.

**Content and communications.** The content record, every evaluation, every
permission request, and every reply are all retained, including the full email
body, date, sender and replier. The D1 build is tracked on #4523 and #4526.

## Rights layers and final status (Product Authority, 2026-10-10)

Permission from the origin covers only the origin's work, for example the
photographer's photo. A picture of Gehrig also needs the people and brands in it
to clear. Each record therefore carries one status per layer and one final
status.

| Column | Who decides | Notes |
| --- | --- | --- |
| `origin_permission` | The origin (photographer, archive, publisher) | Free use, credit cited, or permission given by email |
| `cmg_permission` | CMG (Gehrig name and likeness) | Applies when the content shows or names Gehrig |
| `mlb_permission` | MLB | Applies to MLB marks, logos and MLB-sourced media |
| `yankees_permission` | The Yankees | Applies to Yankees marks, logos and Yankees-sourced media |
| `privacy_status` | LGFC review | Applies when living people or minors appear; `not_applicable` otherwise |
| `final_status` | Computed | `permitted` only when every applicable layer is `permitted` |

Each layer value is `permitted`, `not_permitted`, `not_applicable` or
`for_admin_review`. `not_applicable` never blocks. Any other term, including
`for_admin_review`, counts as not permitted. The LGFC website uses `permitted`
content only. Origin and privacy layers are retained for audit. Further layers follow the
same pattern.

**Party standing.** CMG, MLB and the Yankees each have a standing record (granted,
denied, scope, date). A denial by one of them blocks all content that layer
applies to. A denial by a source blocks that source's content only. A change in
standing re-evaluates every affected record and creates new dated records (see
Records and dates). Outreach to CMG is the first priority.

## Records and dates

- The record date is the date LGFC found the content and created the D1 record.
  It is the date used to order records. Email dates are stored as part of the
  communications about the record and do not order records.
- A permission change creates a new record with the new date. The older record
  moves to the archive table. The active table holds one current record per
  origin URL, so it is also the deduplicated table. The archive is kept forever.
- Retention of all records and communications is permanent.
- Finding the same URL again with no change in permission creates no record.
  Finding it with a changed origin statement or a changed party standing triggers
  re-evaluation and, if the outcome changes, a new record.
- Only `permitted` content is stored in B2. If a later record is not permitted,
  the B2 copy is removed and D1 keeps the history.
- The origin URL is cleaned of unneeded characters (tracking parameters, fragments)
  but must still re-retrieve the origin content. Only https URLs are tracked and
  http is ignored.

## Ambiguity and admin review

- An evaluation that lands ambiguous is treated as `not_permitted` and flagged
  with the reason, so a person can review why. The cause is either the code or an
  external variable that needs a better definition.
- An evaluation that cannot proceed is set to `for_admin_review`. One Issue is
  created per search cycle, listing every topic found in that cycle, assigned to
  team:Operations and the Product Authority, who sets the final state for each.
  Each decision is recorded in D1.

## Fair use and challenges (Product Authority, 2026-10-10)

The short-quote path stays: a short quote with attribution under editorial
fair-use judgment, within the limits of the excerpt table. Rules:

- Only a person makes a fair-use decision. Automation never does; an automated
  evaluation that would depend on fair use is ambiguous and not permitted.
- A fair-use decision is recorded as `permitted` with basis `manual_lgfc_decision`
  and a written rationale, dated like any other record.
- It covers short quotes only, not photos, full articles or video.
- LGFC accepts that any owner may challenge a permission, including in error. When
  an owner contacts LGFC, the content is set to `not_permitted` in a new dated
  record, taken off the site, and the contact is recorded.

## LGFC original content (reworded stories)

A story that LGFC writes in its own words is LGFC original content and enters the
archive as an owned record. Two routes put text into the archive: hosting free-use
text with its source cited, or writing original LGFC content from the facts. Rules
for the second route:

- Facts, dates and events are not protected; the way a source expresses them is.
  Original content is built from facts, in new structure and wording, ideally from
  more than one source.
- It must not follow a single source's structure, sequence or phrasing closely. A
  close paraphrase is still derived from that source and takes that source's status.
  A close adaptation of a CC BY-SA text carries CC BY-SA.
- Text that was not permitted is never reworded into original content by closely
  following it. Writing from the facts across several sources is allowed.
- Quotations are used only if permitted.
- A person edits and approves every original piece before publication. A draft by
  automation or AI is not original LGFC content until a person has done so.
- The record is dated like any other. It lists the source records the facts came
  from, and the story carries a sources list in the default citation format.

## Source cost flag

Origins that require a fee, subscription or other cost are flagged in the D1
`sources` table. Searches skip flagged sources and focus on cost-free options.
Content from a flagged source is `not_permitted` because LGFC does not buy
content. If an automated search finds that a source needs payment, an API key or
other cost, the finding is raised as a decision Issue and the decision is
recorded in D1.

## Citation

LGFC cites the source for all content used. The default format is:
"Title, by Creator, via Source (License)", with the word "origin" linking to the
origin URL. If the source defines a citation format, that format overrides the
default.

## Publishing control

- Automation selects content only from records whose `final_status` is
  `permitted`, filtering in the D1 query and checking again at selection.
- A scheduled action compares published content with D1. If a published record is
  not permitted, or became not permitted after publication, it triggers a recycle
  so automation selects replacement content.
- Manual changes to site content go through a PR, which may also trigger the
  action.

## Usage categories

| Category | Clearance state | Credit |
| --- | --- | --- |
| Free use (public domain, CC0, US government work) | `public-domain-candidate`, then confirmed | Courtesy |
| Free use, first published before 1931 | Public domain on recording the first-publication date and its source; existing public-domain label | Courtesy |
| Free use with credit cited (CC BY, CC BY-SA, stated use-with-credit) | `permission-granted` (license is the grant) | Required |
| Free use with permission given (owner's written grant) | `permission-granted` (reply stored as evidence) | As the owner specified |
| Fee required | `fee-required` | None: never published |

LGFC pays for no content. A fee-required item is still recorded in full, flagged
`FEE REQUIRED: DO NOT USE ON LGFC WEBSITE`, and excluded from publication prep.
Permission requests use `docs/how-to/website/lou-gehrig-permission-request-form-letter.md`.

### Permission scope and archive

Permission is requested once per source and may cover "Gehrig and Gehrig-related
content" the source holds, so one exchange can settle many assets. A grant or
denial covers only the scope its reply states. Every library asset must resolve
to the archived exchange that covers it: the full messages, addresses, message
IDs, attachments, URLs listed, scope, credit wording and conditions. The D1
archive is tracked on #4526; until it exists, originals are kept in the admin
mailbox and referenced from `rights_evidence`.

## Public-domain review process

1. Identify work type (text, photo, government document, etc.).
2. Determine publication date and jurisdiction considerations.
3. Document assessment in notes; do not assume PD from age alone.
4. Set `public-domain-candidate` until Product Authority or qualified review confirms. The exception is a work first published before January 1, 1931 whose first-publication date and the source of that date are recorded: it is public domain, needs no confirmation wait, and takes the existing public-domain label (see Old content is not automatically free).
5. Confirmed public domain may proceed to `approved-for-reference` or public-copy path.

### Old content is not automatically free (Product Authority, 2026-10-20)

Age alone does not make content free to use.

- **First published before January 1, 1931: public domain** in the United States as of 2026, and free to use. It does not wait in `public-domain-candidate`. It is admitted to the D1 and B2 libraries and may be used on the website. It carries the existing public-domain label; no separate label is used.
- **First published from 1931 through 1977: not automatically free.** Protected for 95 years from publication if published with a proper copyright notice and renewed. Public domain only as a one-off exception, when notice or renewal was missed, and that must be shown for the item. Until confirmed it stays `public-domain-candidate` (for example the 1939 farewell speech and the 1942 film are presumed protected).
- The date that counts is the **first publication** date, not the creation or photograph date. Unpublished material is not covered.
- The record carries the first-publication date and the source of that date (`publication_established`, `publication_date_source` on the rights evidence; `original_publication_date` in the content metadata schema). Age alone does not qualify, and an item whose date cannot be sourced stays `public-domain-candidate` or follows the normal rights path.
- The public-domain label covers copyright only. The privacy review, the CMG, MLB and Yankees permission layers, trademarks and logos, and any archive's own terms of access still apply.
- The search guidance is `docs/how-to/website/lou-gehrig-free-use-content-discovery.md`.

## Privacy review process

| Privacy flag | Review action |
| --- | --- |
| `none` | Standard review |
| `living-person` | Verify consent or public-interest editorial justification |
| `donor/member` | Apply Fan Club privacy rules; no unauthorized disclosure |
| `minors` | Escalate to Product Authority; default reject for public use |
| `sensitive` | Redact or defer; document mitigation |
| `other` | Document case-specific review in notes |

Do not publish private personal data about living people without explicit review.

## Excerpt and summary treatment

| Treatment | When allowed | Requirements |
| --- | --- | --- |
| Short quote with attribution | Fair use editorial judgment + rights review | Credit line, source citation |
| Summary in operator words | Rights allow reference | No wholesale copying |
| Photo thumbnail | Rare; high bar | Explicit permission or PD confirmation |

When uncertain, hold the item (`unknown` or `permission-needed`) and defer public-copy approval. Do not substitute a link.

## No-publish conditions

Block publication (public routes, `content_inventory`, Fan Club surfaces) when:

- `review_status` is not `approved-for-public-copy`;
- human editorial approval has not been recorded;
- the two-column outcome is **do not use** (including **pending / pending** for
  new records — see Pending permission and use);
- an explicit deny, fee-required outcome, or revocation applies;
- a stakeholder **channel condition** / approved-use value excludes this surface
  (for example Eig *Luckiest Man* = Website Only — #5774 / #5226);
- `privacy_flag` requires unresolved consent or redaction;
- `factual_confidence` is `low` without approved uncertainty language;
- `rejection_reason` is present;
- source is disallowed per category inventory.

**#5774 clarification:** lifting the old “pending = unused forever” rule does
**not** remove editorial approval or `approved-for-public-copy`. Prefer
LGFC-owned and clearer rights ranks when choosing among alternatives (#5497).
Program #1738 gates still apply.

## Publication approval path

Publication requires sequential gates:

1. Provenance review complete.
2. Rights and privacy review complete.
3. Editorial conversion complete (Task 005).
4. Human editor approval recorded (`reviewer`, `reviewed_at`).
5. Placement decision per unified content workflow.

No automated publication is authorized by Program #1738.

## Acceptance checklist

- [x] Review states documented
- [x] No-publish conditions documented
- [x] Privacy review rules documented
- [x] Copyright/public-domain review documented as operator workflow
