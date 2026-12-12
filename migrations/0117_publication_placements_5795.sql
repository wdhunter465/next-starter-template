-- 0117_publication_placements_5795.sql
-- #6046 / #5795 phase 1.4: append-only publication placements log, built dark.
-- Nothing writes this yet (publish/send paths are later phases). No backfill.
-- Existing inventory placement history / social queue paths are untouched.
--
-- Development first. Production apply needs Product Authority approval on #6046
-- via the #5752 D1 Migrations pipeline (merge applies remotely).
--
-- Rollback: take a D1 export first. Drop the triggers, indexes, then the table.

CREATE TABLE IF NOT EXISTS publication_placements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_item_id INTEGER,
  photo_id INTEGER,
  channel TEXT NOT NULL
    CHECK (channel IN ('website', 'social_media')),
  platform TEXT NOT NULL
    CHECK (platform IN (
      'site', 'facebook', 'instagram', 'x', 'pinterest', 'other'
    )),
  published_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  external_id TEXT,
  external_url TEXT,
  source TEXT NOT NULL
    CHECK (source IN (
      'website_publish', 'social_send', 'manual', 'import', 'other'
    )),
  removed_at TEXT,
  removal_method TEXT
    CHECK (
      removal_method IS NULL
      OR removal_method IN ('automatic', 'manual', 'not_possible')
    ),
  removal_note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Exactly one asset key.
  CHECK (
    (content_item_id IS NOT NULL AND photo_id IS NULL)
    OR (content_item_id IS NULL AND photo_id IS NOT NULL)
  ),
  -- Removal fields stay together: method required when removed_at is set.
  CHECK (
    (removed_at IS NULL AND removal_method IS NULL)
    OR (removed_at IS NOT NULL AND removal_method IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_publication_placements_content_item
  ON publication_placements (content_item_id, published_at)
  WHERE content_item_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_publication_placements_photo
  ON publication_placements (photo_id, published_at)
  WHERE photo_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_publication_placements_open
  ON publication_placements (published_at)
  WHERE removed_at IS NULL;

CREATE TRIGGER IF NOT EXISTS trg_publication_placements_no_delete
BEFORE DELETE ON publication_placements
BEGIN
  SELECT RAISE(ABORT, 'publication_placements rows are append-only; record removal instead of deleting');
END;

-- Only edit allowed: set removal once (removed_at/method/note from unset).
CREATE TRIGGER IF NOT EXISTS trg_publication_placements_remove_only
BEFORE UPDATE ON publication_placements
WHEN OLD.removed_at IS NOT NULL
  OR NEW.id IS NOT OLD.id
  OR NEW.content_item_id IS NOT OLD.content_item_id
  OR NEW.photo_id IS NOT OLD.photo_id
  OR NEW.channel IS NOT OLD.channel
  OR NEW.platform IS NOT OLD.platform
  OR NEW.published_at IS NOT OLD.published_at
  OR NEW.external_id IS NOT OLD.external_id
  OR NEW.external_url IS NOT OLD.external_url
  OR NEW.source IS NOT OLD.source
  OR NEW.created_by IS NOT OLD.created_by
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.removed_at IS NULL
  OR NEW.removal_method IS NULL
BEGIN
  SELECT RAISE(ABORT, 'publication_placements rows are append-only; the only edit is to record removal once');
END;
