-- #6402: the posted Membership Card text says 2026; the website launches 2027-01-01.
-- Changes only the year in "Membership Card" in the title and body. Idempotent: once
-- no row contains "2026 Membership Card", the WHERE clause matches nothing.

UPDATE membership_card_content
SET title = REPLACE(title, '2026 Membership Card', '2027 Membership Card'),
    body_md = REPLACE(body_md, '2026 Membership Card', '2027 Membership Card'),
    updated_at = datetime('now')
WHERE title LIKE '%2026 Membership Card%' OR body_md LIKE '%2026 Membership Card%';
