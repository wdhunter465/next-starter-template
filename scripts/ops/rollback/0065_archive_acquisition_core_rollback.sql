-- 0065_archive_acquisition_core_rollback.sql
-- #2073 Work Package item 6 (#4063): hand-authored emergency schema
-- reversal for migrations/0065_archive_acquisition_core.sql.
--
-- THIS IS NOT A MIGRATIONS/ FILE. It must never be placed in migrations/ --
-- doing so would make it apply automatically (forward) via
-- `wrangler d1 migrations apply` / scripts/d1-prod-migrate.sh / every test
-- harness that globs migrations/*.sql, which is the opposite of what a
-- rollback script must do. This file is applied manually and only when an
-- operator has decided a full schema rollback (not just a code rollback --
-- see docs/ops/how-to/archive-item-rollback-recovery.md for why a code-only
-- rollback is almost always the right choice instead) is genuinely required.
--
-- ============================================================================
-- Why this has guard checks instead of just reversing unconditionally
-- ============================================================================
-- Migration 0065 is purely additive: it widens two CHECK constraints and
-- adds two new tables. Reversing it means narrowing those CHECK constraints
-- back and dropping the new tables -- which is only safe if nothing has
-- actually used the new surface yet. If any archive_items row, any
-- content_items row with input_stream = 'physical_acquisition', or any
-- rights_evidence row with evidence_type = 'donor_agreement' exists, blindly
-- reversing would either silently destroy real donor/custody data (dropping
-- archive_items) or abort mid-rebuild with a CHECK-constraint violation on
-- the INSERT INTO ..._prev SELECT step (narrowing content_items/
-- rights_evidence while a now-forbidden value still exists in the source
-- table) -- exactly the kind of half-applied, partially-dropped state that
-- migration 0059's own header warns a naive PRAGMA foreign_keys toggle can
-- produce under D1's implicit per-migration transaction. The three guard
-- inserts below fail loudly and abort the whole script (see
-- tests/migration-0065-archive-acquisition-rollback.test.ts, which exercises
-- both the guard-refuses-when-unsafe path and the clean-reversal path) --
-- which is the correct, safe failure mode: an operator who hits a refused
-- guard must first decide what to do with the real archive data (the
-- realistic answer is almost always "don't roll back the schema, just roll
-- back the code" -- see the runbook).
--
-- Every statement below runs inside one transaction so a guard failure or
-- any mid-rebuild error leaves the database exactly as it was.

BEGIN IMMEDIATE;

CREATE TABLE _rollback_0065_guard (
  ok INTEGER NOT NULL CHECK (ok = 1)
);

INSERT INTO _rollback_0065_guard (ok)
SELECT CASE
  WHEN EXISTS (SELECT 1 FROM archive_items) THEN 0
  WHEN EXISTS (SELECT 1 FROM content_items WHERE input_stream = 'physical_acquisition') THEN 0
  WHEN EXISTS (SELECT 1 FROM rights_evidence WHERE evidence_type = 'donor_agreement') THEN 0
  ELSE 1
END;

DROP TABLE _rollback_0065_guard;

-- ---------------------------------------------------------------------------
-- Part A: drop the two tables migration 0065 created. Guarded above to be
-- empty, so this discards no data.
-- ---------------------------------------------------------------------------

-- #4523/migration 0084: active_content_items reads content_items, which Part C drops and
-- renames; drop it here and recreate it, unchanged, before COMMIT.
DROP VIEW IF EXISTS active_content_items;

-- #5095/migration 0093: the permission views read content_items; drop them here (dependents
-- first) and recreate them, unchanged, before COMMIT. permission_grants itself is untouched.
DROP VIEW IF EXISTS content_item_permission_status;
DROP VIEW IF EXISTS content_item_party_grants;
DROP VIEW IF EXISTS permission_grant_matches;

DROP TABLE archive_item_custody_events;
DROP TABLE archive_items;

-- ---------------------------------------------------------------------------
-- Part B: rebuild content_items without 'physical_acquisition' in
-- input_stream. Identical to 0065's content_items_next definition with that
-- one CHECK value removed -- every other column/constraint/default carried
-- over verbatim, matching 0065's own "only adds the two new CHECK values"
-- guarantee in reverse.
-- ---------------------------------------------------------------------------

CREATE TABLE content_items_prev (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id TEXT NOT NULL UNIQUE,
  input_stream TEXT NOT NULL CHECK (input_stream IN (
    'public_research', 'member_submission', 'admin_seed', 'scheduled_discovery'
  )),
  title TEXT NOT NULL,
  source_url TEXT,
  source_name TEXT NOT NULL,
  source_owner TEXT,
  source_domain TEXT,
  source_type TEXT NOT NULL CHECK (source_type IN (
    'archive', 'museum', 'newspaper', 'library', 'member', 'social',
    'auction', 'institution', 'operator', 'other'
  )),
  content_type TEXT NOT NULL CHECK (content_type IN (
    'photo', 'article', 'record', 'story', 'video', 'audio', 'artifact', 'quote',
    'timeline_fact', 'biography_note', 'source_lead', 'correction', 'identification', 'other'
  )),
  summary TEXT NOT NULL,
  date_or_period TEXT,
  provenance_notes TEXT,
  rights_status TEXT NOT NULL CHECK (rights_status IN (
    'unknown', 'public_domain_candidate', 'permission_needed', 'permission_requested',
    'permission_granted', 'copyright_restricted', 'blocked', 'lgfc_owned_confirmed'
  )),
  source_trust_status TEXT NOT NULL CHECK (source_trust_status IN (
    'pending', 'trusted', 'questionable', 'blocked', 'deleted'
  )),
  relevance_status TEXT NOT NULL CHECK (relevance_status IN (
    'pending', 'relevant', 'not_relevant', 'uncertain'
  )),
  review_status TEXT NOT NULL CHECK (review_status IN (
    'pending_review', 'approved_internal_reference', 'approved_public_candidate',
    'approved_citation_reference_only', 'deferred_source_verification', 'deferred_rights_review',
    'deferred_privacy_review', 'rejected', 'private_internal_only'
  )),
  publication_status TEXT NOT NULL CHECK (publication_status IN (
    'not_ready', 'draft_candidate', 'staged', 'approved_for_publish',
    'published', 'unpublished', 'archived'
  )),
  publication_target TEXT CHECK (publication_target IS NULL OR publication_target IN (
    'biography', 'timeline', 'gallery', 'library', 'memorabilia', 'article',
    'homepage_feature', 'lou_gehrig_day', 'newsletter', 'social', 'internal_reference_only'
  )),
  privacy_flag TEXT NOT NULL CHECK (privacy_flag IN (
    'none', 'living_person', 'donor_member', 'minors', 'sensitive', 'other'
  )),
  privacy_review_status TEXT NOT NULL CHECK (privacy_review_status IN (
    'not_applicable', 'pending_review', 'approved', 'restricted', 'blocked'
  )),
  credit_line TEXT,
  media_asset_id TEXT,
  duplicate_of TEXT,
  review_priority TEXT NOT NULL CHECK (review_priority IN ('low', 'normal', 'high')),
  admin_notes TEXT,
  source_metadata TEXT NOT NULL DEFAULT '{}',
  source_id INTEGER REFERENCES sources(id),
  submission_queue_id INTEGER REFERENCES submission_queue(submission_id),
  content_inventory_id INTEGER REFERENCES content_inventory(id),
  last_event_at TEXT,
  deleted_at TEXT,
  retention_reason TEXT,
  purge_eligible_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  curator_decision TEXT NOT NULL DEFAULT 'pending'
    CHECK (curator_decision IN ('pending', 'approved', 'disapproved', 'delete')),
  curator_decision_by TEXT,
  curator_decision_at TEXT,
  curator_decision_notes TEXT,
  -- #4523/migration 0084: additive columns, unrelated to 0065 -- carried over verbatim, in
  -- ALTER TABLE order, like every other post-0065 column.
  origin_permission TEXT NOT NULL DEFAULT 'not_permitted'
    CHECK (origin_permission IN ('permitted', 'not_permitted', 'not_applicable', 'for_admin_review')),
  cmg_permission TEXT NOT NULL DEFAULT 'for_admin_review'
    CHECK (cmg_permission IN ('permitted', 'not_permitted', 'not_applicable', 'for_admin_review')),
  mlb_permission TEXT NOT NULL DEFAULT 'for_admin_review'
    CHECK (mlb_permission IN ('permitted', 'not_permitted', 'not_applicable', 'for_admin_review')),
  yankees_permission TEXT NOT NULL DEFAULT 'for_admin_review'
    CHECK (yankees_permission IN ('permitted', 'not_permitted', 'not_applicable', 'for_admin_review')),
  privacy_status TEXT NOT NULL DEFAULT 'for_admin_review'
    CHECK (privacy_status IN ('permitted', 'not_permitted', 'not_applicable', 'for_admin_review')),
  final_status TEXT NOT NULL DEFAULT 'not_permitted'
    CHECK (final_status IN ('permitted', 'not_permitted', 'for_admin_review')),
  outcome_basis TEXT NOT NULL DEFAULT 'pending'
    CHECK (outcome_basis IN (
      'origin_statement', 'email_permission', 'email_denial', 'no_response', 'fee_required',
      'public_domain', 'manual_lgfc_decision', 'pending'
    )),
  outcome_set_at TEXT,
  outcome_set_by TEXT,
  superseded_at TEXT,
  superseded_by TEXT,
  permission_exchange_id INTEGER,
  -- #5053/migration 0091: the quality-gate verdict and the release for edition use.
  gate_decision TEXT CHECK (gate_decision IS NULL OR gate_decision IN ('good', 'needs_review', 'not_good')),
  gate_relevance TEXT CHECK (gate_relevance IS NULL OR gate_relevance IN ('gehrig-primary', 'gehrig-linked', 'manual-keep', 'excluded')),
  gate_reasons TEXT,
  gate_evaluated_at TEXT,
  gate_manual_keep INTEGER NOT NULL DEFAULT 0 CHECK (gate_manual_keep IN (0, 1)),
  released_for_editions_at TEXT,
  release_basis TEXT,
  -- #5098/migration 0094: archive lifecycle.
  lifecycle_state TEXT NOT NULL DEFAULT 'active' CHECK (lifecycle_state IN ('active', 'not_to_be_used', 'ok_to_delete', 'purged')),
  lifecycle_reason TEXT,
  lifecycle_set_at TEXT,
  lifecycle_set_by TEXT,
  lifecycle_issue INTEGER,
  delete_after TEXT,
  -- #5818/migration 0116: nullable owner link, unrelated to 0065 -- carried
  -- over verbatim like every other post-0065 additive content_items column.
  owner_id INTEGER,
  FOREIGN KEY (duplicate_of) REFERENCES content_items_prev(candidate_id) DEFERRABLE INITIALLY DEFERRED
);

INSERT INTO content_items_prev SELECT * FROM content_items;

-- content_item_tags
CREATE TABLE content_item_tags_prev (
  content_item_id INTEGER NOT NULL REFERENCES content_items_prev(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (content_item_id, tag_id)
);
INSERT INTO content_item_tags_prev SELECT * FROM content_item_tags;
DROP TABLE content_item_tags;
ALTER TABLE content_item_tags_prev RENAME TO content_item_tags;

-- member_submissions
CREATE TABLE member_submissions_prev (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_item_id INTEGER NOT NULL UNIQUE REFERENCES content_items_prev(id) ON DELETE CASCADE,
  submitter_id INTEGER REFERENCES submitters(id),
  submission_type TEXT NOT NULL CHECK (submission_type IN (
    'story', 'photo', 'memorabilia', 'correction', 'identification', 'source_lead', 'historical_note'
  )),
  ownership_statement TEXT NOT NULL,
  permission_statement TEXT NOT NULL,
  credit_preference TEXT NOT NULL CHECK (credit_preference IN (
    'public_credit', 'anonymous', 'private', 'custom'
  )),
  privacy_notes TEXT,
  uploaded_media_reference TEXT,
  related_candidate_id TEXT,
  consent_status TEXT NOT NULL CHECK (consent_status IN (
    'pending', 'granted', 'restricted', 'denied'
  )),
  admin_followup_required INTEGER NOT NULL CHECK (admin_followup_required IN (0, 1)),
  submission_queue_id INTEGER REFERENCES submission_queue(submission_id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO member_submissions_prev SELECT * FROM member_submissions;
DROP TABLE member_submissions;
ALTER TABLE member_submissions_prev RENAME TO member_submissions;

-- publication_candidates
CREATE TABLE publication_candidates_prev (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_item_id INTEGER NOT NULL REFERENCES content_items_prev(id) ON DELETE CASCADE,
  publication_target TEXT NOT NULL CHECK (publication_target IN (
    'biography', 'timeline', 'gallery', 'library', 'memorabilia', 'article',
    'homepage_feature', 'lou_gehrig_day', 'newsletter', 'social', 'internal_reference_only'
  )),
  credit_line TEXT,
  staging_notes TEXT,
  approved_by TEXT,
  approved_at TEXT,
  content_inventory_id INTEGER REFERENCES content_inventory(id),
  status TEXT NOT NULL DEFAULT 'staging' CHECK (status IN (
    'staging', 'approved', 'converted', 'withdrawn'
  )),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO publication_candidates_prev SELECT * FROM publication_candidates;
DROP TABLE publication_candidates;
ALTER TABLE publication_candidates_prev RENAME TO publication_candidates;

-- moderation_events
CREATE TABLE moderation_events_prev (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_item_id INTEGER NOT NULL REFERENCES content_items_prev(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'review_state_change', 'rights_update', 'privacy_update', 'publication_prep',
    'duplicate_flagged', 'promotion', 'soft_delete', 'retention_update'
  )),
  actor TEXT,
  from_state TEXT,
  to_state TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO moderation_events_prev SELECT * FROM moderation_events;
DROP TABLE moderation_events;
ALTER TABLE moderation_events_prev RENAME TO moderation_events;

-- rights_evidence -- removes 'donor_agreement' from evidence_type; every
-- other column matches verbatim.
-- #4593 triggers on content_items read rights_evidence. Drop them before this
-- table goes away; Part E recreates them after both tables exist again.
DROP TRIGGER IF EXISTS trg_content_items_conditions_block_permitted_insert;
DROP TRIGGER IF EXISTS trg_content_items_conditions_block_permitted_update;

CREATE TABLE rights_evidence_prev (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_item_id INTEGER NOT NULL REFERENCES content_items_prev(id) ON DELETE CASCADE,
  source_id INTEGER REFERENCES sources(id),
  search_run_id INTEGER REFERENCES content_search_runs(id),
  evidence_type TEXT NOT NULL CHECK (evidence_type IN (
    'openverse_license', 'loc_statement', 'commons_license', 'dpla_rights_statement',
    'usco_search', 'cmg_grant', 'pre_1931_publication', 'member_ownership', 'other'
  )),
  evidence_text TEXT,
  evidence_url TEXT,
  evidence_metadata TEXT NOT NULL DEFAULT '{}',
  reviewer TEXT,
  conclusion TEXT CHECK (conclusion IS NULL OR conclusion IN (
    'public_domain_confirmed', 'permission_granted', 'lgfc_member_owned_item_photo'
  )),
  conclusion_rationale TEXT,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  channel TEXT CHECK (channel IS NULL OR channel IN (
    'website', 'social_media', 'newsletter_email', 'fundraiser_campaign', 'internal_archive_only'
  )),
  rights_holder TEXT,
  repository_or_collection TEXT,
  publication_established INTEGER CHECK (publication_established IS NULL OR publication_established IN (0, 1)),
  us_publication_or_uraa_confirmed INTEGER
    CHECK (us_publication_or_uraa_confirmed IS NULL OR us_publication_or_uraa_confirmed IN (0, 1)),
  publication_date_source TEXT,
  source_filename TEXT,
  tagging_requirements TEXT,
  usage_decision TEXT NOT NULL DEFAULT 'hold'
    CHECK (usage_decision IN ('permit', 'deny', 'hold')),
  -- #4405/migration 0080: additive column, unrelated to 0065 -- carried over
  -- verbatim like every other post-0065 column, so this script keeps
  -- reversing only what 0065 itself changed.
  contact_info TEXT,
  -- #4523/migration 0084: additive columns, carried over verbatim in ALTER TABLE order.
  usage_basis TEXT NOT NULL DEFAULT 'unknown'
    CHECK (usage_basis IN ('free_use', 'free_use_credit', 'free_use_permission', 'fee_required', 'unknown')),
  fee_required INTEGER NOT NULL DEFAULT 0
    CHECK (fee_required IN (0, 1)),
  evidence_text_sha256 TEXT,
  exchange_id INTEGER,
  -- #4593/migration 0087: additive columns, carried over verbatim in ALTER TABLE order.
  has_conditions INTEGER NOT NULL DEFAULT 0
    CHECK (has_conditions IN (0, 1)),
  conditions_text TEXT
);
INSERT INTO rights_evidence_prev SELECT * FROM rights_evidence;
DROP TABLE rights_evidence;
ALTER TABLE rights_evidence_prev RENAME TO rights_evidence;

-- ---------------------------------------------------------------------------
-- Part C: nothing references the widened content_items anymore -- safe to
-- drop and rename the reverted replacement into place.
-- ---------------------------------------------------------------------------

DROP TABLE content_items;
ALTER TABLE content_items_prev RENAME TO content_items;

-- ---------------------------------------------------------------------------
-- Part D: recreate every index migration 0065 (re)created, verbatim.
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_content_items_review_queue
  ON content_items(
    review_status,
    CASE review_priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
    updated_at DESC
  )
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_publication_status
  ON content_items(publication_status, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_input_stream
  ON content_items(input_stream, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_source_trust
  ON content_items(source_trust_status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_rights_status
  ON content_items(rights_status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_privacy_review
  ON content_items(privacy_review_status, privacy_flag)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_duplicate_of
  ON content_items(duplicate_of)
  WHERE duplicate_of IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_media_asset
  ON content_items(media_asset_id)
  WHERE media_asset_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_submission_queue
  ON content_items(submission_queue_id)
  WHERE submission_queue_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_content_inventory
  ON content_items(content_inventory_id)
  WHERE content_inventory_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_source_id
  ON content_items(source_id)
  WHERE source_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_deleted_at
  ON content_items(deleted_at)
  WHERE deleted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_purge_eligible
  ON content_items(purge_eligible_at)
  WHERE purge_eligible_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_curator_decision
  ON content_items(curator_decision, curator_decision_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_content_item_tags_tag
  ON content_item_tags(tag_id);

CREATE INDEX IF NOT EXISTS idx_member_submissions_submitter
  ON member_submissions(submitter_id);

CREATE INDEX IF NOT EXISTS idx_member_submissions_consent
  ON member_submissions(consent_status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_member_submissions_queue
  ON member_submissions(submission_queue_id)
  WHERE submission_queue_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_publication_candidates_item_target
  ON publication_candidates(content_item_id, publication_target);

CREATE INDEX IF NOT EXISTS idx_publication_candidates_content_item
  ON publication_candidates(content_item_id, status);

CREATE INDEX IF NOT EXISTS idx_publication_candidates_target
  ON publication_candidates(publication_target, status);

CREATE INDEX IF NOT EXISTS idx_moderation_events_content_item_created
  ON moderation_events(content_item_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_moderation_events_event_type
  ON moderation_events(event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_rights_evidence_content_item
  ON rights_evidence(content_item_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_rights_evidence_conclusion
  ON rights_evidence(conclusion)
  WHERE conclusion IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rights_evidence_search_run
  ON rights_evidence(search_run_id)
  WHERE search_run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rights_evidence_content_item_channel
  ON rights_evidence(content_item_id, channel, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_rights_evidence_usage_decision
  ON rights_evidence(usage_decision)
  WHERE usage_decision = 'hold';

-- ---------------------------------------------------------------------------
-- Part E: recreate the migration 0084 (#4523) indexes, view and triggers that dropping and
-- rebuilding content_items and rights_evidence removed, verbatim from 0084.
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_content_items_final_status
  ON content_items(final_status)
  WHERE superseded_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_content_items_source_url_active
  ON content_items(source_url)
  WHERE superseded_at IS NULL AND source_url IS NOT NULL;

CREATE VIEW IF NOT EXISTS active_content_items AS
  SELECT * FROM content_items WHERE superseded_at IS NULL AND lifecycle_state = 'active';

-- #5098/migration 0094: the lifecycle index and triggers, recreated unchanged.
CREATE INDEX IF NOT EXISTS idx_content_items_lifecycle_state
  ON content_items (lifecycle_state) WHERE lifecycle_state <> 'active';

CREATE TRIGGER IF NOT EXISTS trg_content_items_lifecycle_legal_move
BEFORE UPDATE OF lifecycle_state ON content_items
WHEN NEW.lifecycle_state IS NOT OLD.lifecycle_state
 AND NOT ((OLD.lifecycle_state = 'active' AND NEW.lifecycle_state = 'not_to_be_used')
       OR (OLD.lifecycle_state = 'not_to_be_used' AND NEW.lifecycle_state IN ('active', 'ok_to_delete'))
       OR (OLD.lifecycle_state = 'ok_to_delete' AND NEW.lifecycle_state IN ('not_to_be_used', 'purged')))
BEGIN
  SELECT RAISE(ABORT, 'illegal lifecycle move: active, not_to_be_used, ok_to_delete, purged only move one legal step at a time');
END;

CREATE TRIGGER IF NOT EXISTS trg_content_items_lifecycle_needs_reason
BEFORE UPDATE OF lifecycle_state ON content_items
WHEN NEW.lifecycle_state IS NOT OLD.lifecycle_state
 AND (NEW.lifecycle_reason IS NULL OR trim(NEW.lifecycle_reason) = '' OR NEW.lifecycle_reason IS OLD.lifecycle_reason)
BEGIN
  SELECT RAISE(ABORT, 'a lifecycle move needs a new reason');
END;

CREATE TRIGGER IF NOT EXISTS trg_content_items_lifecycle_delete_after
BEFORE UPDATE OF lifecycle_state ON content_items
WHEN NEW.lifecycle_state = 'ok_to_delete' AND NEW.delete_after IS NULL
BEGIN
  SELECT RAISE(ABORT, 'ok_to_delete needs delete_after, the end of the waiting period');
END;

CREATE TRIGGER IF NOT EXISTS trg_content_items_lifecycle_waiting_period
BEFORE UPDATE OF lifecycle_state ON content_items
WHEN NEW.lifecycle_state = 'purged' AND OLD.lifecycle_state = 'ok_to_delete'
 AND (OLD.delete_after IS NULL OR OLD.delete_after > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
BEGIN
  SELECT RAISE(ABORT, 'purged needs the waiting period to have passed (delete_after)');
END;

CREATE TRIGGER IF NOT EXISTS trg_content_items_lifecycle_event
AFTER UPDATE OF lifecycle_state ON content_items
WHEN NEW.lifecycle_state IS NOT OLD.lifecycle_state
BEGIN
  INSERT INTO archive_lifecycle_events (content_item_id, from_state, to_state, reason, actor, issue_number, delete_after)
  VALUES (NEW.id, OLD.lifecycle_state, NEW.lifecycle_state, NEW.lifecycle_reason, NEW.lifecycle_set_by, NEW.lifecycle_issue, NEW.delete_after);
END;

-- #5095/migration 0093: the permission views, recreated unchanged.
-- One row per live content record and per active grant that covers it.
CREATE VIEW IF NOT EXISTS permission_grant_matches AS
SELECT ci.id AS content_item_id, g.id AS grant_id, g.party, g.status, g.permitted_website, g.permitted_social
  FROM content_items ci
  JOIN permission_grants g
    ON g.revoked_at IS NULL
   AND (g.effective_from IS NULL OR g.effective_from <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
   AND (g.effective_until IS NULL OR g.effective_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
   AND (g.scope_type = 'all'
        OR (g.scope_type = 'content_item' AND g.scope_value = CAST(ci.id AS TEXT))
        OR (g.scope_type = 'source_domain' AND g.scope_value = ci.source_domain)
        OR (g.scope_type = 'source_owner' AND g.scope_value = ci.source_owner)
        OR (g.scope_type = 'content_type' AND g.scope_value = ci.content_type))
 WHERE ci.superseded_at IS NULL;

-- Per record: for each party, whether an active grant denies, approves each channel, approves
-- at all, or says not in purview.
CREATE VIEW IF NOT EXISTS content_item_party_grants AS
SELECT content_item_id,
       MAX(party = 'cmg' AND status = 'denied') AS cmg_denied,
       MAX(party = 'cmg' AND status = 'approved' AND permitted_website = 1) AS cmg_approved_website,
       MAX(party = 'cmg' AND status = 'approved' AND permitted_social = 1) AS cmg_approved_social,
       MAX(party = 'cmg' AND status = 'approved') AS cmg_approved_any,
       MAX(party = 'cmg' AND status = 'not_in_purview') AS cmg_not_in_purview,
       MAX(party = 'mlb' AND status = 'denied') AS mlb_denied,
       MAX(party = 'mlb' AND status = 'approved' AND permitted_website = 1) AS mlb_approved_website,
       MAX(party = 'mlb' AND status = 'approved' AND permitted_social = 1) AS mlb_approved_social,
       MAX(party = 'mlb' AND status = 'approved') AS mlb_approved_any,
       MAX(party = 'mlb' AND status = 'not_in_purview') AS mlb_not_in_purview,
       MAX(party = 'yankees' AND status = 'denied') AS yankees_denied,
       MAX(party = 'yankees' AND status = 'approved' AND permitted_website = 1) AS yankees_approved_website,
       MAX(party = 'yankees' AND status = 'approved' AND permitted_social = 1) AS yankees_approved_social,
       MAX(party = 'yankees' AND status = 'approved') AS yankees_approved_any,
       MAX(party = 'yankees' AND status = 'not_in_purview') AS yankees_not_in_purview
  FROM permission_grant_matches
 GROUP BY content_item_id;

CREATE VIEW IF NOT EXISTS content_item_permission_status AS
SELECT content_item_id, candidate_id, origin_permission, privacy_status, outcome_basis,
       cmg_website, mlb_website, yankees_website, cmg_social, mlb_social, yankees_social,
       CASE
         WHEN origin_permission = 'not_permitted' OR privacy_status = 'not_permitted' OR outcome_basis = 'fee_required'
           OR cmg_website IN ('denied', 'not_covered') OR mlb_website IN ('denied', 'not_covered') OR yankees_website IN ('denied', 'not_covered') THEN 'not_permitted'
         WHEN origin_permission = 'permitted' AND privacy_status IN ('permitted', 'not_applicable')
           AND cmg_website IN ('approved', 'not_applicable') AND mlb_website IN ('approved', 'not_applicable') AND yankees_website IN ('approved', 'not_applicable') THEN 'permitted'
         ELSE 'for_admin_review'
       END AS computed_status_website,
       CASE
         WHEN origin_permission = 'not_permitted' OR privacy_status = 'not_permitted' OR outcome_basis = 'fee_required'
           OR cmg_social IN ('denied', 'not_covered') OR mlb_social IN ('denied', 'not_covered') OR yankees_social IN ('denied', 'not_covered') THEN 'not_permitted'
         WHEN origin_permission = 'permitted' AND privacy_status IN ('permitted', 'not_applicable')
           AND cmg_social IN ('approved', 'not_applicable') AND mlb_social IN ('approved', 'not_applicable') AND yankees_social IN ('approved', 'not_applicable') THEN 'permitted'
         ELSE 'for_admin_review'
       END AS computed_status_social
  FROM (
    SELECT ci.id AS content_item_id, ci.candidate_id, ci.origin_permission, ci.privacy_status, ci.outcome_basis,
           CASE
             WHEN COALESCE(pg.cmg_denied, 0) = 1 OR ci.cmg_permission = 'not_permitted' THEN 'denied'
             WHEN COALESCE(pg.cmg_approved_website, 0) = 1 OR ci.cmg_permission = 'permitted' THEN 'approved'
             WHEN COALESCE(pg.cmg_approved_any, 0) = 1 THEN 'not_covered'
             WHEN COALESCE(pg.cmg_not_in_purview, 0) = 1 OR ci.cmg_permission = 'not_applicable' THEN 'not_applicable'
             ELSE 'pending'
           END AS cmg_website,
           CASE
             WHEN COALESCE(pg.mlb_denied, 0) = 1 OR ci.mlb_permission = 'not_permitted' THEN 'denied'
             WHEN COALESCE(pg.mlb_approved_website, 0) = 1 OR ci.mlb_permission = 'permitted' THEN 'approved'
             WHEN COALESCE(pg.mlb_approved_any, 0) = 1 THEN 'not_covered'
             WHEN COALESCE(pg.mlb_not_in_purview, 0) = 1 OR ci.mlb_permission = 'not_applicable' THEN 'not_applicable'
             ELSE 'pending'
           END AS mlb_website,
           CASE
             WHEN COALESCE(pg.yankees_denied, 0) = 1 OR ci.yankees_permission = 'not_permitted' THEN 'denied'
             WHEN COALESCE(pg.yankees_approved_website, 0) = 1 OR ci.yankees_permission = 'permitted' THEN 'approved'
             WHEN COALESCE(pg.yankees_approved_any, 0) = 1 THEN 'not_covered'
             WHEN COALESCE(pg.yankees_not_in_purview, 0) = 1 OR ci.yankees_permission = 'not_applicable' THEN 'not_applicable'
             ELSE 'pending'
           END AS yankees_website,
           CASE
             WHEN COALESCE(pg.cmg_denied, 0) = 1 OR ci.cmg_permission = 'not_permitted' THEN 'denied'
             WHEN COALESCE(pg.cmg_approved_social, 0) = 1 OR ci.cmg_permission = 'permitted' THEN 'approved'
             WHEN COALESCE(pg.cmg_approved_any, 0) = 1 THEN 'not_covered'
             WHEN COALESCE(pg.cmg_not_in_purview, 0) = 1 OR ci.cmg_permission = 'not_applicable' THEN 'not_applicable'
             ELSE 'pending'
           END AS cmg_social,
           CASE
             WHEN COALESCE(pg.mlb_denied, 0) = 1 OR ci.mlb_permission = 'not_permitted' THEN 'denied'
             WHEN COALESCE(pg.mlb_approved_social, 0) = 1 OR ci.mlb_permission = 'permitted' THEN 'approved'
             WHEN COALESCE(pg.mlb_approved_any, 0) = 1 THEN 'not_covered'
             WHEN COALESCE(pg.mlb_not_in_purview, 0) = 1 OR ci.mlb_permission = 'not_applicable' THEN 'not_applicable'
             ELSE 'pending'
           END AS mlb_social,
           CASE
             WHEN COALESCE(pg.yankees_denied, 0) = 1 OR ci.yankees_permission = 'not_permitted' THEN 'denied'
             WHEN COALESCE(pg.yankees_approved_social, 0) = 1 OR ci.yankees_permission = 'permitted' THEN 'approved'
             WHEN COALESCE(pg.yankees_approved_any, 0) = 1 THEN 'not_covered'
             WHEN COALESCE(pg.yankees_not_in_purview, 0) = 1 OR ci.yankees_permission = 'not_applicable' THEN 'not_applicable'
             ELSE 'pending'
           END AS yankees_social
      FROM content_items ci
      LEFT JOIN content_item_party_grants pg ON pg.content_item_id = ci.id
     WHERE ci.superseded_at IS NULL
  );

CREATE TRIGGER IF NOT EXISTS trg_content_items_final_status_insert
BEFORE INSERT ON content_items
WHEN NEW.final_status = 'permitted' AND (
  NEW.origin_permission <> 'permitted'
  OR NEW.cmg_permission NOT IN ('permitted', 'not_applicable')
  OR NEW.mlb_permission NOT IN ('permitted', 'not_applicable')
  OR NEW.yankees_permission NOT IN ('permitted', 'not_applicable')
  OR NEW.privacy_status NOT IN ('permitted', 'not_applicable')
  OR NEW.outcome_basis = 'fee_required'
)
BEGIN
  SELECT RAISE(ABORT, 'final_status permitted requires origin permitted and every other layer permitted or not_applicable');
END;

CREATE TRIGGER IF NOT EXISTS trg_content_items_final_status_update
BEFORE UPDATE ON content_items
WHEN NEW.final_status = 'permitted' AND (
  NEW.origin_permission <> 'permitted'
  OR NEW.cmg_permission NOT IN ('permitted', 'not_applicable')
  OR NEW.mlb_permission NOT IN ('permitted', 'not_applicable')
  OR NEW.yankees_permission NOT IN ('permitted', 'not_applicable')
  OR NEW.privacy_status NOT IN ('permitted', 'not_applicable')
  OR NEW.outcome_basis = 'fee_required'
)
BEGIN
  SELECT RAISE(ABORT, 'final_status permitted requires origin permitted and every other layer permitted or not_applicable');
END;

CREATE TRIGGER IF NOT EXISTS trg_rights_evidence_fee_required_insert
BEFORE INSERT ON rights_evidence
WHEN (NEW.fee_required = 1 OR NEW.usage_basis = 'fee_required') AND NEW.usage_decision <> 'deny'
BEGIN
  SELECT RAISE(ABORT, 'fee-required evidence must have usage_decision deny');
END;

CREATE TRIGGER IF NOT EXISTS trg_rights_evidence_fee_required_update
BEFORE UPDATE ON rights_evidence
WHEN (NEW.fee_required = 1 OR NEW.usage_basis = 'fee_required') AND NEW.usage_decision <> 'deny'
BEGIN
  SELECT RAISE(ABORT, 'fee-required evidence must have usage_decision deny');
END;

-- #4526/migration 0085: indexes on the exchange columns. The permission_exchanges
-- tables themselves are not part of the 0065 surface and are not dropped here.
CREATE INDEX IF NOT EXISTS idx_content_items_permission_exchange
  ON content_items(permission_exchange_id)
  WHERE permission_exchange_id IS NOT NULL;

-- #5053/migration 0091: index on the release column.
CREATE INDEX IF NOT EXISTS idx_content_items_released_for_editions
  ON content_items(released_for_editions_at)
  WHERE released_for_editions_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rights_evidence_exchange
  ON rights_evidence(exchange_id)
  WHERE exchange_id IS NOT NULL;

-- #4593/migration 0087: condition denial triggers, recreated because the rebuild drops them.
CREATE TRIGGER IF NOT EXISTS trg_rights_evidence_has_conditions_insert
BEFORE INSERT ON rights_evidence
WHEN NEW.has_conditions = 1 AND NEW.usage_decision <> 'deny'
BEGIN
  SELECT RAISE(ABORT, 'conditional evidence must have usage_decision deny');
END;

CREATE TRIGGER IF NOT EXISTS trg_rights_evidence_has_conditions_update
BEFORE UPDATE ON rights_evidence
WHEN NEW.has_conditions = 1 AND NEW.usage_decision <> 'deny'
BEGIN
  SELECT RAISE(ABORT, 'conditional evidence must have usage_decision deny');
END;

CREATE TRIGGER IF NOT EXISTS trg_content_items_conditions_block_permitted_insert
BEFORE INSERT ON content_items
WHEN NEW.final_status = 'permitted' AND EXISTS (
  SELECT 1 FROM rights_evidence
  WHERE content_item_id = NEW.id AND has_conditions = 1
)
BEGIN
  SELECT RAISE(ABORT, 'conditional evidence cannot support final_status permitted');
END;

CREATE TRIGGER IF NOT EXISTS trg_content_items_conditions_block_permitted_update
BEFORE UPDATE ON content_items
WHEN NEW.final_status = 'permitted' AND EXISTS (
  SELECT 1 FROM rights_evidence
  WHERE content_item_id = NEW.id AND has_conditions = 1
)
BEGIN
  SELECT RAISE(ABORT, 'conditional evidence cannot support final_status permitted');
END;

CREATE TRIGGER IF NOT EXISTS trg_rights_evidence_conditions_block_permitted_insert
BEFORE INSERT ON rights_evidence
WHEN NEW.has_conditions = 1 AND EXISTS (
  SELECT 1 FROM content_items
  WHERE id = NEW.content_item_id AND final_status = 'permitted'
)
BEGIN
  SELECT RAISE(ABORT, 'conditional evidence cannot support final_status permitted');
END;

CREATE TRIGGER IF NOT EXISTS trg_rights_evidence_conditions_block_permitted_update
BEFORE UPDATE ON rights_evidence
WHEN NEW.has_conditions = 1 AND EXISTS (
  SELECT 1 FROM content_items
  WHERE id = NEW.content_item_id AND final_status = 'permitted'
)
BEGIN
  SELECT RAISE(ABORT, 'conditional evidence cannot support final_status permitted');
END;

COMMIT;
