-- 0115_use_decision_master_5786.sql
-- #6043 / #5786: master permit/deny decision record, built dark.
-- No reader, writer, backfill, existing trigger change, or Production apply is
-- authorized by this migration. Production apply follows the #5752 route.
-- Merging this file only lands the Development schema definition.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS content_use_decision (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_item_id INTEGER REFERENCES content_items(id),
  photo_id INTEGER REFERENCES photos(id),
  written_permission TEXT NOT NULL DEFAULT 'pending'
    CHECK (written_permission IN ('granted', 'pending', 'denied')),
  interim_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (interim_status IN ('granted', 'pending', 'denied')),
  effective_from TEXT,
  effective_until TEXT,
  notes TEXT,
  approved_use TEXT NOT NULL DEFAULT 'ALL'
    CHECK (approved_use IN ('ALL', 'Website Only', 'Social Only')),
  permitted_website INTEGER NOT NULL DEFAULT 1 CHECK (permitted_website IN (0, 1)),
  permitted_social INTEGER NOT NULL DEFAULT 1 CHECK (permitted_social IN (0, 1)),
  override_kind TEXT CHECK (override_kind IS NULL OR override_kind IN ('permit', 'deny')),
  override_start TEXT,
  override_end TEXT,
  override_admin TEXT,
  override_reason TEXT,
  override_batch_id TEXT,
  removal_flagged_at TEXT,
  removal_reason TEXT,
  identifies_minor INTEGER NOT NULL DEFAULT 0 CHECK (identifies_minor IN (0, 1)),
  no_permission_needed INTEGER NOT NULL DEFAULT 0 CHECK (no_permission_needed IN (0, 1)),
  owner_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (
    (content_item_id IS NOT NULL AND photo_id IS NULL)
    OR (content_item_id IS NULL AND photo_id IS NOT NULL)
  ),
  CHECK (effective_from IS NULL OR effective_until IS NULL OR effective_from < effective_until),
  CHECK (
    (approved_use = 'ALL' AND permitted_website = 1 AND permitted_social = 1)
    OR (approved_use = 'Website Only' AND permitted_website = 1 AND permitted_social = 0)
    OR (approved_use = 'Social Only' AND permitted_website = 0 AND permitted_social = 1)
  ),
  CHECK (
    override_kind IS NOT NULL
    OR (
      override_start IS NULL
      AND override_end IS NULL
      AND override_admin IS NULL
      AND override_reason IS NULL
      AND override_batch_id IS NULL
    )
  ),
  CHECK (
    override_kind IS NULL
    OR (override_start IS NOT NULL AND override_admin IS NOT NULL AND override_reason IS NOT NULL)
  ),
  CHECK (override_kind <> 'permit' OR override_end IS NOT NULL),
  CHECK (override_start IS NULL OR override_end IS NULL OR override_start < override_end),
  CHECK ((removal_flagged_at IS NULL) = (removal_reason IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_content_use_decision_content_item
  ON content_use_decision(content_item_id)
  WHERE content_item_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_content_use_decision_photo
  ON content_use_decision(photo_id)
  WHERE photo_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_use_decision_status
  ON content_use_decision(written_permission, interim_status);

CREATE INDEX IF NOT EXISTS idx_content_use_decision_channel
  ON content_use_decision(approved_use, permitted_website, permitted_social);

CREATE INDEX IF NOT EXISTS idx_content_use_decision_removal
  ON content_use_decision(removal_flagged_at)
  WHERE removal_flagged_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS content_use_decision_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  decision_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('insert', 'update', 'delete')),
  actor TEXT,
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  before_json TEXT,
  after_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_content_use_decision_history_decision
  ON content_use_decision_history(decision_id, id);

CREATE TRIGGER IF NOT EXISTS trg_content_use_decision_history_insert
AFTER INSERT ON content_use_decision
BEGIN
  INSERT INTO content_use_decision_history (decision_id, action, actor, before_json, after_json)
  VALUES (
    NEW.id,
    'insert',
    NEW.override_admin,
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
      'updated_at', NEW.updated_at
    )
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_content_use_decision_history_update
AFTER UPDATE ON content_use_decision
BEGIN
  INSERT INTO content_use_decision_history (decision_id, action, actor, before_json, after_json)
  VALUES (
    NEW.id,
    'update',
    NEW.override_admin,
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
      'updated_at', OLD.updated_at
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
      'updated_at', NEW.updated_at
    )
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_content_use_decision_history_delete
AFTER DELETE ON content_use_decision
BEGIN
  INSERT INTO content_use_decision_history (decision_id, action, actor, before_json, after_json)
  VALUES (
    OLD.id,
    'delete',
    OLD.override_admin,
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
      'updated_at', OLD.updated_at
    ),
    NULL
  );
END;
