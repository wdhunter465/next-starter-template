-- 0122_seed_collectorfocus_source_6371.sql
-- #6371: allowlist the club's Collector Focus collection for content-search recording runs.
-- Pattern matches migrations 0113 / 0118 (idempotent INSERT OR IGNORE).
-- source_trust_status `trusted` means allowlisted for recording runs, not
-- rights-cleared. Rights conclusions stay human-only.
-- robots.txt checked 2026-12-27: /collection/LouGehrigFanClub is not disallowed.
-- An adapter or query-plan step is a follow-up; this only allowlists the domain.

INSERT OR IGNORE INTO sources (source_domain, source_name, source_type, source_trust_status, source_citation)
VALUES
  (
    'collectorfocus.com',
    'Collector Focus (LouGehrigFanClub collection)',
    'other',
    'trusted',
    'Club collection https://www.collectorfocus.com/collection/LouGehrigFanClub (9 items in 1 album on 2026-12-27); allowlisted for recording runs (#6371); not cleared'
  );
