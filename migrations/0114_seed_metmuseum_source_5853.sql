-- 0114_seed_metmuseum_source_5853.sql
-- #5853 / #5955: seed Met Museum allowlist domain (swap for DigitalNC).
-- Pattern matches migrations 0055 / 0107 / 0113 (idempotent INSERT OR IGNORE).
-- source_trust_status `trusted` means allowlisted for recording runs, not
-- rights-cleared. Rights conclusions stay human-only.

INSERT OR IGNORE INTO sources (source_domain, source_name, source_type, source_trust_status, source_citation)
VALUES
  (
    'metmuseum.org',
    'Metropolitan Museum of Art',
    'museum',
    'trusted',
    'Met Museum Collection API (keyless v1.1 search + v1 objects); swap for digitalnc.org TLS unreachable from Cloud (#5853/#5955); allowlisted for recording runs; not cleared'
  );
