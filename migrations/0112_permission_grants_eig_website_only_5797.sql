-- 0112_permission_grants_eig_website_only_5797.sql
-- #5797 / #5774 / #5226: Jonathan Eig *Luckiest Man* is website-only (no social).
-- Migration 0103 recorded permitted_social = 1 in error relative to Product Authority.
--
-- Append-only correction:
--   1. Revoke the active approved Eig source_owner grant that allows social.
--   2. Insert a new approved grant: website = 1, social = 0.
--
-- Views from 0103 are unchanged (still cmg/mlb/yankees layers). Operators must keep
-- excluding Eig from social queues until channel views include eig (#5785).
-- Production apply: merge then #5752 D1 Migrations pipeline. No connector writes.
--
-- Rollback: take a D1 export first. Revoke the new website-only row and append a
-- corrected grant if Product Authority directs (do not un-revoke history).

UPDATE permission_grants
   SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       revoked_reason = 'Superseded by #5797: Eig Luckiest Man is website-only / no social (#5774 / #5226). Prior 0103 row had permitted_social = 1.'
 WHERE party = 'eig'
   AND status = 'approved'
   AND scope_type = 'source_owner'
   AND scope_value = 'Jonathan Eig'
   AND permitted_social = 1
   AND revoked_at IS NULL;

INSERT INTO permission_grants (
  party, rights_holder, status, scope_type, scope_value,
  permitted_website, permitted_social, terms_text, credit_wording, recorded_by
)
VALUES (
  'eig',
  'Jonathan Eig',
  'approved',
  'source_owner',
  'Jonathan Eig',
  1,
  0,
  'Text stories and quotes from the book Luckiest Man only. No photos. Website only; no social media posting. Permission given directly by the author to Product Authority (Bill); no fee. Corrected 2026-12-09 on #5797 (supersedes 0103 social=1).',
  'From Luckiest Man: The Life and Death of Lou Gehrig by Jonathan Eig (Simon & Schuster, 2005). Used with the author''s permission.',
  'Product Authority (recorded by Cursor Cloud, #5797)'
);
