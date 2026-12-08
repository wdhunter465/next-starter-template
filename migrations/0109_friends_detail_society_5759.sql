-- 0109_friends_detail_society_5759.sql
-- #5759: add nullable friends.detail; set Society tile blurb + openable detail.
-- Does not edit 0077_seed_friend_lou_gehrig_society_4344.sql.
-- UPDATE is idempotent. ALTER runs once via the D1 migration ledger.

ALTER TABLE friends ADD COLUMN detail TEXT;

UPDATE friends
SET blurb = 'A nonprofit foundation, established in 1946',
    detail = 'A private 501(c)(3) foundation, established in 1946 and founded by Lou Gehrig''s physician, Dr. Caldwell B. Esselstyn. It supports public health education, disease prevention, and medical research, and holds the rights to Gehrig''s name, image, voice, words, and signature.',
    updated_at = datetime('now')
WHERE name = 'The Lou Gehrig Society'
  AND url IN (
    'https://www.thelougehrigsociety.org/',
    'https://www.thelougehrigsociety.org',
    'https://thelougehrigsociety.org/',
    'https://thelougehrigsociety.org'
  );
