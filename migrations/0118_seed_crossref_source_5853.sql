-- 0118_seed_crossref_source_5853.sql
-- #5853: seed Crossref allowlist domain (keyless replacement after #5908 declined keyed hosts).
-- Pattern matches migrations 0055 / 0107 / 0113 / 0114 (idempotent INSERT OR IGNORE).
-- source_trust_status `trusted` means allowlisted for recording runs, not
-- rights-cleared. Rights conclusions stay human-only.

INSERT OR IGNORE INTO sources (source_domain, source_name, source_type, source_trust_status, source_citation)
VALUES
  (
    'crossref.org',
    'Crossref',
    'archive',
    'trusted',
    'Crossref Works REST API (keyless); bibliographic metadata and DOI links; allowlisted for recording runs (#5853); not cleared'
  );
