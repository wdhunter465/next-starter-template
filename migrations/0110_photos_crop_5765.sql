-- 0110_photos_crop_5765.sql
-- #5765 PR1: per-photo crop box + review decision. Original B2 object is never modified.
-- Crop is pixel coordinates on the original (x,y,w,h). ALTER runs once via the D1 migration ledger.

ALTER TABLE photos ADD COLUMN crop_x INTEGER;
ALTER TABLE photos ADD COLUMN crop_y INTEGER;
ALTER TABLE photos ADD COLUMN crop_w INTEGER;
ALTER TABLE photos ADD COLUMN crop_h INTEGER;
-- NULL = not reviewed; 'cropped' = box set; 'none_needed' = reviewed with no crop
ALTER TABLE photos ADD COLUMN crop_decision TEXT;
ALTER TABLE photos ADD COLUMN crop_reviewed_at TEXT;

CREATE INDEX IF NOT EXISTS idx_photos_crop_decision
  ON photos (crop_decision);
