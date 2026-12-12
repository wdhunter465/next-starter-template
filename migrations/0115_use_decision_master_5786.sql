-- 0115_use_decision_master_5786.sql
-- #6043 / #5786 phase 1.1: master content-use decision record, built dark.
-- Nothing reads or writes this yet. Existing permission_grants / rights_evidence /
-- 0087 triggers are untouched (Product Authority D4 on #6042).
--
-- Development first. Production apply needs Product Authority approval on #6043
-- via the #5752 D1 Migrations pipeline. Do not enable CONTENT_PERMISSION_GATE_ENABLED
-- (needs #4569).
--
-- Rollback: take a D1 export first. Drop the history triggers, then the two tables.
-- No other schema is referenced by foreign key from these tables (owner_id is nullable
-- without FK until the owner table lands).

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
  owner_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Exactly one of content_item_id or photo_id.
  CHECK (
    (content_item_id IS NOT NULL AND photo_id IS NULL)
    OR (content_item_id IS NULL AND photo_id IS NOT NULL)
  ),
  -- approved_use stays consistent with channel flags.
  CHECK (
    (approved_use = 'ALL' AND permitted_website = 1 AND permitted_social = 1)
    OR (approved_use = 'Website Only' AND permitted_website = 1 AND permitted_social = 0)
    OR (approved_use = 'Social Only' AND permitted_website = 0 AND permitted_social = 1)
  ),
  -- Override-permit requires start, end, admin, and reason. Override-deny may omit end.
  CHECK (
    override_kind IS NULL
    OR (
      override_kind = 'deny'
      AND override_start IS NOT NULL
      AND override_admin IS NOT NULL
      AND override_reason IS NOT NULL
    )
    OR (
      override_kind = 'permit'
      AND override_start IS NOT NULL
      AND override_end IS NOT NULL
      AND override_admin IS NOT NULL
      AND override_reason IS NOT NULL
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_content_use_decision_content_item
  ON content_use_decision(content_item_id)
  WHERE content_item_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_content_use_decision_photo
  ON content_use_decision(photo_id)
  WHERE photo_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_use_decision_override_batch
  ON content_use_decision(override_batch_id)
  WHERE override_batch_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_use_decision_removal
  ON content_use_decision(removal_flagged_at)
  WHERE removal_flagged_at IS NOT NULL;

-- Append-only audit of every insert and update to the master record.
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
  ON content_use_decision_history(decision_id, changed_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_content_use_decision_history_insert
AFTER INSERT ON content_use_decision
BEGIN
  INSERT INTO content_use_decision_history (decision_id, changed_by, change_kind, before_json, after_json)
  VALUES (
    NEW.id,
    NULL,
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
      'owner_id', NEW.owner_id
    )
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_content_use_decision_history_update
AFTER UPDATE ON content_use_decision
BEGIN
  INSERT INTO content_use_decision_history (decision_id, changed_by, change_kind, before_json, after_json)
  VALUES (
    NEW.id,
    NULL,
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
      'owner_id', OLD.owner_id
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
      'owner_id', NEW.owner_id
    )
  );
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
