-- 0119_use_decision_on_insert_5786.sql
-- #6203 / #5786 phase 2.0: every new content_items and photos record gets its own
-- content_use_decision row, pending/pending (decided as deny, D1), at insert time,
-- whatever code path inserts it. Lands before the #6199 backfill so the backfill is
-- a single pass.
--
-- Legacy tables, legacy permission answers and the 0087 triggers are untouched.
-- Existing records are not touched here; they are the backfill's job (#6199).
--
-- The NOT EXISTS guard is required, not just OR IGNORE: SQLite applies the outer
-- statement's conflict policy to statements inside a trigger body, so an outer
-- INSERT OR REPLACE INTO photos (the seed path) would turn OR IGNORE into REPLACE
-- and delete and recreate an existing decision row. With the guard no conflict is
-- raised, so the outer policy never applies and an existing row is never overwritten.
--
-- INSERT OR REPLACE on photos that conflicts on photo_id but supplies a new id
-- deletes the old photos row without firing delete triggers; its decision row stays
-- keyed to the removed id (an orphan, still pending/pending) and the new id gets
-- its own row. No unique-key clash and no aborted insert.
--
-- Development first. Production apply needs Product Authority's Go on #6203 via the
-- #5752 D1 Migrations pipeline.
--
-- Rollback: DROP TRIGGER trg_content_items_use_decision_on_insert;
--           DROP TRIGGER trg_photos_use_decision_on_insert;
-- Rows already created stay pending/pending and are harmless to keep.

CREATE TRIGGER IF NOT EXISTS trg_content_items_use_decision_on_insert
AFTER INSERT ON content_items
BEGIN
  INSERT OR IGNORE INTO content_use_decision (
    content_item_id, written_permission, interim_status, approved_use, permitted_website, permitted_social
  )
  SELECT NEW.id, 'pending', 'pending', 'ALL', 1, 1
  WHERE NOT EXISTS (
    SELECT 1 FROM content_use_decision WHERE content_item_id = NEW.id
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_photos_use_decision_on_insert
AFTER INSERT ON photos
BEGIN
  INSERT OR IGNORE INTO content_use_decision (
    photo_id, written_permission, interim_status, approved_use, permitted_website, permitted_social
  )
  SELECT NEW.id, 'pending', 'pending', 'ALL', 1, 1
  WHERE NOT EXISTS (
    SELECT 1 FROM content_use_decision WHERE photo_id = NEW.id
  );
END;
