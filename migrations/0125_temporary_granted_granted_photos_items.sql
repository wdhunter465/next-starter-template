-- 0125_temporary_granted_granted_photos_items.sql
-- #6420 (extends #6358 / #6386 / #6042): temporary granted / granted use decision for every photo and
-- every text record, per Product Authority 2027-01-01: "Rights = granted/granted temporary permission
-- for every text article and picture until I instruct you otherwise."
--
-- written_permission here records that temporary instruction, not a letter from a rights holder; the
-- note on every changed row says so.
--
-- 1. Photos: the insert trigger now makes a new photo granted / granted (blocked and copyright
--    restricted photos still arrive pending / pending).
-- 2. Text records: the insert trigger on content_items does the same (same exclusions).
-- 3. One-off update of existing rows to granted / granted. Not touched: minors, removal-flagged rows,
--    rows with an override, and photos or records whose rights_status is blocked or copyright_restricted.
--    The update trigger on content_use_decision writes each change to content_use_decision_history
--    (before_json holds the old values: that is the rollback).
--
-- Development first. Production apply through the #5752 D1 Migrations pipeline.
--
-- Rollback: recreate the 0123 photos trigger and the 0119 content_items trigger; restore rows changed
-- by step 3 from content_use_decision_history (change_kind 'update', note 6420).

DROP TRIGGER IF EXISTS trg_photos_use_decision_on_insert;

CREATE TRIGGER trg_photos_use_decision_on_insert
AFTER INSERT ON photos
BEGIN
  INSERT OR IGNORE INTO content_use_decision (
    photo_id, written_permission, interim_status, approved_use, permitted_website, permitted_social, notes
  )
  SELECT NEW.id,
         CASE WHEN COALESCE(NEW.rights_status, 'unreviewed') IN ('blocked', 'copyright_restricted') THEN 'pending' ELSE 'granted' END,
         CASE WHEN COALESCE(NEW.rights_status, 'unreviewed') IN ('blocked', 'copyright_restricted') THEN 'pending' ELSE 'granted' END,
         'ALL', 1, 1,
         CASE WHEN COALESCE(NEW.rights_status, 'unreviewed') IN ('blocked', 'copyright_restricted')
              THEN NULL
              ELSE 'temporary granted, Product Authority 2027-01-01 (#6420), pending CMG and Gehrig estate updates' END
  WHERE NOT EXISTS (
    SELECT 1 FROM content_use_decision WHERE photo_id = NEW.id
  );
END;

DROP TRIGGER IF EXISTS trg_content_items_use_decision_on_insert;

CREATE TRIGGER trg_content_items_use_decision_on_insert
AFTER INSERT ON content_items
BEGIN
  INSERT OR IGNORE INTO content_use_decision (
    content_item_id, written_permission, interim_status, approved_use, permitted_website, permitted_social, notes
  )
  SELECT NEW.id,
         CASE WHEN COALESCE(NEW.rights_status, 'unknown') IN ('blocked', 'copyright_restricted') THEN 'pending' ELSE 'granted' END,
         CASE WHEN COALESCE(NEW.rights_status, 'unknown') IN ('blocked', 'copyright_restricted') THEN 'pending' ELSE 'granted' END,
         'ALL', 1, 1,
         CASE WHEN COALESCE(NEW.rights_status, 'unknown') IN ('blocked', 'copyright_restricted')
              THEN NULL
              ELSE 'temporary granted, Product Authority 2027-01-01 (#6420), pending CMG and Gehrig estate updates' END
  WHERE NOT EXISTS (
    SELECT 1 FROM content_use_decision WHERE content_item_id = NEW.id
  );
END;

UPDATE content_use_decision
   SET written_permission = 'granted',
       interim_status = 'granted',
       notes = CASE
                 WHEN notes IS NULL OR notes = '' THEN 'temporary granted, Product Authority 2027-01-01 (#6420), pending CMG and Gehrig estate updates'
                 ELSE notes || ' | temporary granted, Product Authority 2027-01-01 (#6420), pending CMG and Gehrig estate updates'
               END,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE NOT (written_permission = 'granted' AND interim_status = 'granted')
   AND identifies_minor = 0
   AND removal_flagged_at IS NULL
   AND override_kind IS NULL
   AND (
     (photo_id IS NOT NULL AND photo_id IN (
        SELECT id FROM photos WHERE COALESCE(rights_status, 'unreviewed') NOT IN ('blocked', 'copyright_restricted')))
     OR
     (content_item_id IS NOT NULL AND content_item_id IN (
        SELECT id FROM content_items WHERE COALESCE(rights_status, 'unknown') NOT IN ('blocked', 'copyright_restricted')))
   );
