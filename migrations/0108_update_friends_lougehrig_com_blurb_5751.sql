-- 0108_update_friends_lougehrig_com_blurb_5751.sql
-- #5751: correct LouGehrig.com Friends blurb (legacy Society site; drop inaccurate archive wording).
-- Idempotent: sets the approved blurb for matching rows; safe to re-run.
-- Does not edit 0072_seed_friends_lougehrig_partners_2859.sql.

UPDATE friends
SET blurb = 'A legacy website with basic Lou Gehrig player information, now associated with The Lou Gehrig Society (thelougehrigsociety.org).'
WHERE name = 'LouGehrig.com'
  AND (
    url = 'https://lougehrig.com/'
    OR url = 'https://lougehrig.com'
  );
