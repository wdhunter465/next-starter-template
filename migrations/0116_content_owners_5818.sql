-- 0116_content_owners_5818.sql
-- #6045 / #5818 phase 1.3: content owner master, agreements, and record link, built dark.
-- Nothing reads or writes these yet. No backfill from source_owner / rights_holder
-- (phase 2; needs admin confirmation). Existing permission_grants / rights_evidence /
-- content_use_decision are untouched beyond a nullable owner_id on content_items.
--
-- Development first. Production apply needs Product Authority approval on #6045
-- via the #5752 D1 Migrations pipeline.
--
-- Rollback: take a D1 export first. Drop junction triggers/indexes, drop
-- content_item_owners, drop agreement triggers, drop content_owner_agreements,
-- drop content_owners. The content_items.owner_id column is additive and may be
-- left in place (stop using it) without a rebuild.

-- ---------------------------------------------------------------------------
-- content_owners: durable owner master (unknown owner is NOT a row)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS content_owners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  display_name TEXT NOT NULL,
  owner_kind TEXT NOT NULL DEFAULT 'organization'
    CHECK (owner_kind IN ('person', 'estate', 'publisher', 'repository', 'organization', 'unknown')),
  contact_notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_content_owners_display_name
  ON content_owners (display_name);

-- ---------------------------------------------------------------------------
-- content_owner_agreements: append-only current + history (supersede pattern)
-- Channel scope matches permission_grants / content_use_decision approved_use.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS content_owner_agreements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES content_owners (id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('granted', 'pending', 'denied', 'none')),
  approved_use TEXT NOT NULL DEFAULT 'ALL'
    CHECK (approved_use IN ('ALL', 'Website Only', 'Social Only')),
  permitted_website INTEGER NOT NULL DEFAULT 1 CHECK (permitted_website IN (0, 1)),
  permitted_social INTEGER NOT NULL DEFAULT 1 CHECK (permitted_social IN (0, 1)),
  effective_from TEXT,
  effective_until TEXT,
  source_issue TEXT,
  exchange_id INTEGER,
  grant_id INTEGER,
  terms_text TEXT,
  credit_wording TEXT,
  recorded_by TEXT,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  superseded_at TEXT,
  CHECK (
    (approved_use = 'ALL' AND permitted_website = 1 AND permitted_social = 1)
    OR (approved_use = 'Website Only' AND permitted_website = 1 AND permitted_social = 0)
    OR (approved_use = 'Social Only' AND permitted_website = 0 AND permitted_social = 1)
  ),
  CHECK (
    status IN ('pending', 'none')
    OR (source_issue IS NOT NULL AND length(trim(source_issue)) > 0)
  ),
  CHECK (
    effective_from IS NULL
    OR effective_until IS NULL
    OR effective_from < effective_until
  )
);

CREATE INDEX IF NOT EXISTS idx_content_owner_agreements_owner_current
  ON content_owner_agreements (owner_id, status)
  WHERE superseded_at IS NULL;

CREATE TRIGGER IF NOT EXISTS trg_content_owner_agreements_no_delete
BEFORE DELETE ON content_owner_agreements
BEGIN
  SELECT RAISE(ABORT, 'content_owner_agreements rows are append-only; supersede instead of deleting');
END;

-- Only edit allowed: set superseded_at once (from NULL to a timestamp).
CREATE TRIGGER IF NOT EXISTS trg_content_owner_agreements_supersede_only
BEFORE UPDATE ON content_owner_agreements
WHEN OLD.superseded_at IS NOT NULL
  OR NEW.id IS NOT OLD.id
  OR NEW.owner_id IS NOT OLD.owner_id
  OR NEW.status IS NOT OLD.status
  OR NEW.approved_use IS NOT OLD.approved_use
  OR NEW.permitted_website IS NOT OLD.permitted_website
  OR NEW.permitted_social IS NOT OLD.permitted_social
  OR NEW.effective_from IS NOT OLD.effective_from
  OR NEW.effective_until IS NOT OLD.effective_until
  OR NEW.source_issue IS NOT OLD.source_issue
  OR NEW.exchange_id IS NOT OLD.exchange_id
  OR NEW.grant_id IS NOT OLD.grant_id
  OR NEW.terms_text IS NOT OLD.terms_text
  OR NEW.credit_wording IS NOT OLD.credit_wording
  OR NEW.recorded_by IS NOT OLD.recorded_by
  OR NEW.recorded_at IS NOT OLD.recorded_at
  OR NEW.superseded_at IS NULL
BEGIN
  SELECT RAISE(ABORT, 'content_owner_agreements rows are append-only; the only edit is to supersede once');
END;

-- ---------------------------------------------------------------------------
-- content_item_owners: Multi junction (ordinal orders linked owners)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS content_item_owners (
  content_item_id INTEGER NOT NULL,
  owner_id INTEGER NOT NULL REFERENCES content_owners (id),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  PRIMARY KEY (content_item_id, owner_id),
  UNIQUE (content_item_id, ordinal)
);

CREATE INDEX IF NOT EXISTS idx_content_item_owners_owner
  ON content_item_owners (owner_id);

-- ---------------------------------------------------------------------------
-- content_items.owner_id: nullable single-owner link (no rebuild, no backfill)
-- ---------------------------------------------------------------------------
ALTER TABLE content_items ADD COLUMN owner_id INTEGER;
