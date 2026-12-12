-- 0115_use_decision_master_5786.sql
-- #6043 / #5786 phase 1.1: master content-use decision record, built dark.
--
-- Product Authority decisions (2026-12-11, recorded on #6042 / #5786):
--   D1  new row defaults pending/pending (master reads as deny)
--   D2  two status columns + dated status fields
--   D3  time-limited override with batch id for group overrides
--   D4  channel conditions in this first migration (approved_use + permitted_*)
--       Existing permission_grants, rights_evidence, and 0087 triggers are not touched.
--
-- Table name: content_use_decision (proposed on #6043).
-- Keyed to exactly one of content_item_id or photo_id. owner_id is nullable with no FK yet
-- (owner tables arrive in a later step). No reader, no writer, no backfill in this Issue.
--
-- Development first. Production apply needs Product Authority approval on #6043 via #5752.
-- Do not enable CONTENT_PERMISSION_GATE_ENABLED (needs #4569).
--
-- Rollback (Development): drop the history triggers, history table, then the master table.
--   DROP TRIGGER IF EXISTS trg_content_use_decision_history_insert;
--   DROP TRIGGER IF EXISTS trg_content_use_decision_history_update;
--   DROP TRIGGER IF EXISTS trg_content_use_decision_no_delete;
--   DROP TRIGGER IF EXISTS trg_content_use_decision_history_no_update;
--   DROP TRIGGER IF EXISTS trg_content_use_decision_history_no_delete;
--   DROP TABLE IF EXISTS content_use_decision_history;
--   DROP TABLE IF EXISTS content_use_decision;

CREATE TABLE IF NOT EXISTS content_use_decision (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_item_id INTEGER,
  photo_id INTEGER,
  written_permission TEXT NOT NULL DEFAULT 'pending'
    CHECK (written_permission IN ('granted', 'pending', 'denied')),
  interim_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (interim_status IN ('granted', 'pending', 'denied')),
  effective_from TEXT,
  effective_until TEXT,
  notes TEXT,
  approved_use TEXT NOT NULL DEFAULT 'ALL'
    CHECK (approved_use IN ('ALL', 'Website Only', 'Social Only')),
  permitted_website INTEGER NOT NULL DEFAULT 1
    CHECK (permitted_website IN (0, 1)),
  permitted_social INTEGER NOT NULL DEFAULT 1
    CHECK (permitted_social IN (0, 1)),
  override_kind TEXT
    CHECK (override_kind IS NULL OR override_kind IN ('permit', 'deny')),
  override_start TEXT,
  override_end TEXT,
  override_admin TEXT,
  override_reason TEXT,
  override_batch_id TEXT,
  removal_flagged_at TEXT,
  removal_reason TEXT,
  identifies_minor INTEGER NOT NULL DEFAULT 0
    CHECK (identifies_minor IN (0, 1)),
  no_permission_needed INTEGER NOT NULL DEFAULT 0
    CHECK (no_permission_needed IN (0, 1)),
  owner_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by TEXT,
  updated_by TEXT,
  CHECK (
    (content_item_id IS NOT NULL AND photo_id IS NULL)
    OR (content_item_id IS NULL AND photo_id IS NOT NULL)
  ),
  CHECK (
    (approved_use = 'ALL' AND permitted_website = 1 AND permitted_social = 1)
    OR (approved_use = 'Website Only' AND permitted_website = 1 AND permitted_social = 0)
    OR (approved_use = 'Social Only' AND permitted_website = 0 AND permitted_social = 1)
  ),
  CHECK (
    override_kind IS NULL
    OR (
      override_kind = 'permit'
      AND override_start IS NOT NULL
      AND override_end IS NOT NULL
      AND override_admin IS NOT NULL
      AND length(trim(override_admin)) > 0
      AND override_reason IS NOT NULL
      AND length(trim(override_reason)) > 0
    )
    OR (
      override_kind = 'deny'
      AND override_start IS NOT NULL
      AND override_admin IS NOT NULL
      AND length(trim(override_admin)) > 0
      AND override_reason IS NOT NULL
      AND length(trim(override_reason)) > 0
    )
  ),
  CHECK (
    (removal_flagged_at IS NULL AND removal_reason IS NULL)
    OR (removal_flagged_at IS NOT NULL AND removal_reason IS NOT NULL AND length(trim(removal_reason)) > 0)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_content_use_decision_content_item
  ON content_use_decision (content_item_id)
  WHERE content_item_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_content_use_decision_photo
  ON content_use_decision (photo_id)
  WHERE photo_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_use_decision_owner
  ON content_use_decision (owner_id)
  WHERE owner_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_use_decision_override_batch
  ON content_use_decision (override_batch_id)
  WHERE override_batch_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_use_decision_removal
  ON content_use_decision (removal_flagged_at)
  WHERE removal_flagged_at IS NOT NULL;

-- Append-only history: who, when, before, after for every change.
CREATE TABLE IF NOT EXISTS content_use_decision_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  decision_id INTEGER NOT NULL,
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  changed_by TEXT,
  change_kind TEXT NOT NULL CHECK (change_kind IN ('insert', 'update')),
  before_json TEXT,
  after_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_content_use_decision_history_decision
  ON content_use_decision_history (decision_id, changed_at, id);

CREATE TRIGGER IF NOT EXISTS trg_content_use_decision_history_insert
AFTER INSERT ON content_use_decision
BEGIN
  INSERT INTO content_use_decision_history (
    decision_id, changed_by, change_kind, before_json, after_json
  ) VALUES (
    NEW.id,
    NEW.created_by,
    'insert',
    NULL,
    json_object(
      'id', NEW.id,
      'content_item_id', NEW.content_item_id,
      'photo_id', NEW.photo_id,
      'written_permission', NEW.written_permission,
      'interim_status', NEW.interim_status,
      'effective_from', NEW.effective_from,
      'effective_until', NEW.effective_until,
      'notes', NEW.notes,
      'approved_use', NEW.approved_use,
      'permitted_website', NEW.permitted_website,
      'permitted_social', NEW.permitted_social,
      'override_kind', NEW.override_kind,
      'override_start', NEW.override_start,
      'override_end', NEW.override_end,
      'override_admin', NEW.override_admin,
      'override_reason', NEW.override_reason,
      'override_batch_id', NEW.override_batch_id,
      'removal_flagged_at', NEW.removal_flagged_at,
      'removal_reason', NEW.removal_reason,
      'identifies_minor', NEW.identifies_minor,
      'no_permission_needed', NEW.no_permission_needed,
      'owner_id', NEW.owner_id,
      'created_at', NEW.created_at,
      'updated_at', NEW.updated_at,
      'created_by', NEW.created_by,
      'updated_by', NEW.updated_by
    )
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_content_use_decision_history_update
AFTER UPDATE ON content_use_decision
BEGIN
  INSERT INTO content_use_decision_history (
    decision_id, changed_by, change_kind, before_json, after_json
  ) VALUES (
    NEW.id,
    NEW.updated_by,
    'update',
    json_object(
      'id', OLD.id,
      'content_item_id', OLD.content_item_id,
      'photo_id', OLD.photo_id,
      'written_permission', OLD.written_permission,
      'interim_status', OLD.interim_status,
      'effective_from', OLD.effective_from,
      'effective_until', OLD.effective_until,
      'notes', OLD.notes,
      'approved_use', OLD.approved_use,
      'permitted_website', OLD.permitted_website,
      'permitted_social', OLD.permitted_social,
      'override_kind', OLD.override_kind,
      'override_start', OLD.override_start,
      'override_end', OLD.override_end,
      'override_admin', OLD.override_admin,
      'override_reason', OLD.override_reason,
      'override_batch_id', OLD.override_batch_id,
      'removal_flagged_at', OLD.removal_flagged_at,
      'removal_reason', OLD.removal_reason,
      'identifies_minor', OLD.identifies_minor,
      'no_permission_needed', OLD.no_permission_needed,
      'owner_id', OLD.owner_id,
      'created_at', OLD.created_at,
      'updated_at', OLD.updated_at,
      'created_by', OLD.created_by,
      'updated_by', OLD.updated_by
    ),
    json_object(
      'id', NEW.id,
      'content_item_id', NEW.content_item_id,
      'photo_id', NEW.photo_id,
      'written_permission', NEW.written_permission,
      'interim_status', NEW.interim_status,
      'effective_from', NEW.effective_from,
      'effective_until', NEW.effective_until,
      'notes', NEW.notes,
      'approved_use', NEW.approved_use,
      'permitted_website', NEW.permitted_website,
      'permitted_social', NEW.permitted_social,
      'override_kind', NEW.override_kind,
      'override_start', NEW.override_start,
      'override_end', NEW.override_end,
      'override_admin', NEW.override_admin,
      'override_reason', NEW.override_reason,
      'override_batch_id', NEW.override_batch_id,
      'removal_flagged_at', NEW.removal_flagged_at,
      'removal_reason', NEW.removal_reason,
      'identifies_minor', NEW.identifies_minor,
      'no_permission_needed', NEW.no_permission_needed,
      'owner_id', NEW.owner_id,
      'created_at', NEW.created_at,
      'updated_at', NEW.updated_at,
      'created_by', NEW.created_by,
      'updated_by', NEW.updated_by
    )
  );
END;

-- Master rows are not deleted; removal is the removal_flagged_* path (deny).
CREATE TRIGGER IF NOT EXISTS trg_content_use_decision_no_delete
BEFORE DELETE ON content_use_decision
BEGIN
  SELECT RAISE(ABORT, 'content_use_decision rows are not deleted; set removal_flagged_at instead');
END;

CREATE TRIGGER IF NOT EXISTS trg_content_use_decision_history_no_update
BEFORE UPDATE ON content_use_decision_history
BEGIN
  SELECT RAISE(ABORT, 'content_use_decision_history is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_content_use_decision_history_no_delete
BEFORE DELETE ON content_use_decision_history
BEGIN
  SELECT RAISE(ABORT, 'content_use_decision_history is append-only');
END;
