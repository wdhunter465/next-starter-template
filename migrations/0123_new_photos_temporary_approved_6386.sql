-- 0123_new_photos_temporary_approved_6386.sql
-- #6386 / #6358 / #6042: photos are in a temporary approved state (written pending, interim
-- granted) until CMG and the Gehrig estate answer, per Product Authority 2026-12-27 and
-- 2026-12-30 ("Go with (a)"). Migration 0121 set the existing photos, but a new photo still
-- arrives pending / pending from the 0119 insert trigger, so the cutover (USE_DECISION_LIVE)
-- would hide every new upload (9777 to 9779 on 12-28 to 12-30).
--
-- 1. Replace the photos insert trigger: a new photo the legacy rule permits (rights_status
--    not blocked / copyright_restricted) arrives pending / granted with the same note as 0121.
--    Blocked and restricted photos still arrive pending / pending. The NOT EXISTS guard and
--    the OR IGNORE of 0119 are kept (see 0119 for why). content_items are unchanged.
-- 2. One-off update, same rule as 0121, for photos still pending / pending that the legacy
--    rule permits. Minors, removal-flagged rows, blocked and restricted photos are not touched.
--    The update trigger on content_use_decision writes each change to
--    content_use_decision_history (before_json holds the old values: that is the rollback).
--
-- Development first. Production apply needs Product Authority's Go on #6386 via the #5752
-- D1 Migrations pipeline.
--
-- Rollback: recreate the 0119 trigger body (pending / pending for every new photo); restore
-- rows changed by step 2 from content_use_decision_history (change_kind 'update', note 6386).

DROP TRIGGER IF EXISTS trg_photos_use_decision_on_insert;

CREATE TRIGGER trg_photos_use_decision_on_insert
AFTER INSERT ON photos
BEGIN
  INSERT OR IGNORE INTO content_use_decision (
    photo_id, written_permission, interim_status, approved_use, permitted_website, permitted_social, notes
  )
  SELECT NEW.id, 'pending',
         CASE WHEN COALESCE(NEW.rights_status, 'unreviewed') IN ('blocked', 'copyright_restricted')
              THEN 'pending' ELSE 'granted' END,
         'ALL', 1, 1,
         CASE WHEN COALESCE(NEW.rights_status, 'unreviewed') IN ('blocked', 'copyright_restricted')
              THEN NULL
              ELSE 'temporary approved state, 2026-12-27, pending CMG and Gehrig estate updates (#6386)' END
  WHERE NOT EXISTS (
    SELECT 1 FROM content_use_decision WHERE photo_id = NEW.id
  );
END;

UPDATE content_use_decision
   SET interim_status = 'granted',
       notes = CASE
                 WHEN notes IS NULL OR notes = '' THEN 'temporary approved state, 2026-12-27, pending CMG and Gehrig estate updates (#6386)'
                 ELSE notes || ' | temporary approved state, 2026-12-27, pending CMG and Gehrig estate updates (#6386)'
               END,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE photo_id IS NOT NULL
   AND written_permission = 'pending'
   AND interim_status = 'pending'
   AND identifies_minor = 0
   AND removal_flagged_at IS NULL
   AND photo_id IN (
     SELECT id FROM photos
      WHERE COALESCE(rights_status, 'unreviewed') NOT IN ('blocked', 'copyright_restricted')
   );
