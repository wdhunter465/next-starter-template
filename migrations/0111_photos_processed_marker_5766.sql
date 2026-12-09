-- 0111_photos_processed_marker_5766.sql
-- #5766: LGFC_ prefix = processed. Old B2 objects are not renamed; D1 holds the marker.
-- source_filename keeps the original upload name (e.g. IMG_5864.png).
-- ALTER runs once via the D1 migration ledger. UPDATE backfill is idempotent.

ALTER TABLE photos ADD COLUMN source_filename TEXT;
ALTER TABLE photos ADD COLUMN processed_at TEXT;

-- Photos whose stored key/url already carries LGFC_ were produced by intake utilities.
-- Use instr() (not LIKE): underscore is a LIKE wildcard in SQLite.
UPDATE photos
SET processed_at = COALESCE(NULLIF(trim(created_at), ''), datetime('now'))
WHERE processed_at IS NULL
  AND (
    instr(lower(COALESCE(url, '')), 'lgfc_') > 0
    OR instr(lower(COALESCE(photo_id, '')), 'lgfc_') = 1
  );

CREATE INDEX IF NOT EXISTS idx_photos_processed_at
  ON photos (processed_at);
