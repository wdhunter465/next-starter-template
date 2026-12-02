-- 0106_membership_card_remove_placeholder_5634.sql
-- #5634: the posted membership card text (row id 4) still ends with the seed placeholder from
-- 0022_membership_card_content.sql, stored as literal backslash-n characters:
--   instructions content.\n\nSource-of-truth reference: /docs/MembershipCard.MD\n
-- Product Authority, 2026-12-02: that line should not be published.
--
-- Cuts the text at 'instructions content.', trims trailing blank lines and spaces, then adds the line
-- "Membership cards are available while supplies last." after a blank line (Product Authority, 2026-12-02).
-- Touches only the posted row. Guarded, so a second run changes nothing, and a row without the placeholder is left alone.
--
-- Rollback: restore the original text recorded in the first comment on #5634.
UPDATE membership_card_content
SET body_md = rtrim(substr(body_md, 1, instr(body_md, 'instructions content.') - 1), char(10) || ' ')
                || char(10) || char(10) || 'Membership cards are available while supplies last.',
    updated_at = datetime('now')
WHERE id = 4
  AND status = 'posted'
  AND instr(body_md, 'instructions content.') > 0;
