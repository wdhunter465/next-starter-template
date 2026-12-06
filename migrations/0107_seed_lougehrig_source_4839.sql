-- 0107_seed_lougehrig_source_4839.sql
-- #5457 (follow-up to #4839): seed lougehrig.com as an allowlisted discovery
-- source so content_search_runs.source_id can reference sources(id).
-- Pattern matches migration 0055 INSERT OR IGNORE seeds.
-- source_trust_status `trusted` means allowlisted for recording runs, not
-- rights-cleared. Rights conclusions stay human-only.

INSERT OR IGNORE INTO sources (source_domain, source_name, source_type, source_trust_status, source_citation)
VALUES (
  'lougehrig.com',
  'CMG Worldwide',
  'operator',
  'trusted',
  'Official Lou Gehrig / CMG Worldwide estate site; discovery source for the lougehrig collector (#4839); allowlisted, not cleared'
);
