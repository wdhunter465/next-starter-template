-- 0126_publish_verified_stories_club_home.sql
-- #6422: approve the verified draft stories for the fan club page. Product Authority, 2027-01-01:
-- the fan club page has shown the same four stories for months. The club home rotation picks only
-- from published stories whose allowed_sections include club_home; four qualified. The stories loaded
-- from the batches (#5225) were never approved, so the pool stayed at four.
--
-- Publishes every canonical draft story that is verified (its review notes do not say UNVERIFIED) and
-- has a source name and a credit line, and makes it available to club_home, library, search and
-- related_content. Unverified stories stay draft until they pass the source check (#5224). The six
-- book listings (published, library and search) are not touched.
--
-- Development first. Production apply through the #5752 D1 Migrations pipeline; merging the PR is the
-- approval (Product Authority or a CMO holder who did not implement it).
--
-- Rollback: UPDATE content_inventory SET status = 'draft', published_at = NULL,
--   allowed_sections = '["library"]' WHERE review_notes LIKE '%published for club_home (#6422)%';

UPDATE content_inventory
   SET status = 'published',
       published_at = COALESCE(published_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
       allowed_sections = '["club_home","library","search","related_content"]',
       review_notes = COALESCE(review_notes, '') || ' | published for club_home (#6422), Product Authority 2027-01-01',
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE canonical = 1
   AND status = 'draft'
   AND COALESCE(review_notes, '') NOT LIKE '%UNVERIFIED%'
   AND COALESCE(TRIM(source_name), '') <> ''
   AND COALESCE(TRIM(credit_line), '') <> '';
