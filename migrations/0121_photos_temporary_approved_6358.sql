-- 0121_photos_temporary_approved_6358.sql
-- #6358 / #6042 D2: photos are in a temporary approved state (written pending, interim granted)
-- until CMG and the Gehrig estate answer, per Product Authority 2026-12-27. The #6199 backfill
-- had set photos with rights_hold = 1 to denied / denied and four photos to pending / pending;
-- the legacy rule permits all of them, so the cutover would have taken them off the website.
--
-- Only photos the legacy rule permits (rights_status not blocked / copyright_restricted),
-- that are not minors, not removal-flagged, and not already granted. Blocked and restricted
-- photos, minors and removals keep their rows. Overrides are left alone.
-- The update trigger on content_use_decision writes every change, with its time, to
-- content_use_decision_history (before_json holds the old values: that is the rollback).
--
-- Development first. Production apply needs Product Authority's Go on #6358 via the #5752
-- D1 Migrations pipeline.
--
-- Rollback: for each decision_id changed, restore written_permission and interim_status from
-- the matching content_use_decision_history row (change_kind 'update', note 6358).

UPDATE content_use_decision
   SET written_permission = 'pending',
       interim_status = 'granted',
       notes = CASE
                 WHEN notes IS NULL OR notes = '' THEN 'temporary approved state, 2026-12-27, pending CMG and Gehrig estate updates (#6358)'
                 ELSE notes || ' | temporary approved state, 2026-12-27, pending CMG and Gehrig estate updates (#6358)'
               END,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE photo_id IS NOT NULL
   AND NOT (written_permission = 'pending' AND interim_status = 'granted')
   AND NOT (interim_status = 'granted' AND written_permission = 'granted')
   AND identifies_minor = 0
   AND removal_flagged_at IS NULL
   AND photo_id IN (
     SELECT id FROM photos
      WHERE COALESCE(rights_status, 'unreviewed') NOT IN ('blocked', 'copyright_restricted')
   );
