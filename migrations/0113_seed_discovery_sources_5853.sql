-- 0113_seed_discovery_sources_5853.sql
-- #5853: seed 13 additional discovery allowlist domains (PR1).
-- Pattern matches migrations 0055 / 0107 (idempotent INSERT OR IGNORE).
-- source_trust_status `trusted` means allowlisted for recording runs, not
-- rights-cleared. Rights conclusions stay human-only.
-- Terms/robots checks recorded on #5853 (2026-12-09). Adapters and query-plan
-- steps are follow-up PRs; do not add rejected Veridian hosts
-- (nyshistoricnewspapers.org, cdnc.ucr.edu) or deferred baseballhall.org.

INSERT OR IGNORE INTO sources (source_domain, source_name, source_type, source_trust_status, source_citation)
VALUES
  (
    'digitalcollections.nypl.org',
    'NYPL Digital Collections',
    'library',
    'trusted',
    'New York Public Library Digital Collections API; photos/prints/newspapers; allowlisted for recording runs (#5853); not cleared'
  ),
  (
    'calisphere.org',
    'Calisphere',
    'library',
    'trusted',
    'University of California Calisphere aggregated library/museum collections API; allowlisted (#5853); not cleared'
  ),
  (
    'hathitrust.org',
    'HathiTrust',
    'library',
    'trusted',
    'HathiTrust Digital Library bibliographic API (keyless); public-domain books/periodicals; allowlisted (#5853); not cleared'
  ),
  (
    'flickr.com',
    'Flickr The Commons',
    'other',
    'trusted',
    'Flickr API only (robots Disallow:/ for HTML crawl); The Commons public-domain photos; allowlisted (#5853); not cleared'
  ),
  (
    'sabr.org',
    'Society for American Baseball Research',
    'institution',
    'trusted',
    'SABR biographies and research site; allowlisted for recording runs (#5853); not cleared; many items need permission'
  ),
  (
    'retrosheet.org',
    'Retrosheet',
    'archive',
    'trusted',
    'Retrosheet box scores and play-by-play files; notice required; allowlisted (#5853); not cleared'
  ),
  (
    'wikidata.org',
    'Wikidata',
    'other',
    'trusted',
    'Wikidata structured data API (keyless); identifiers and facts for Gehrig-related entities; allowlisted (#5853); not cleared'
  ),
  (
    'digitalnc.org',
    'DigitalNC',
    'newspaper',
    'trusted',
    'North Carolina Digital Heritage Center newspapers and collections; allowlisted (#5853); not cleared'
  ),
  (
    'trove.nla.gov.au',
    'Trove (National Library of Australia)',
    'library',
    'trusted',
    'Trove API (key required); Australian newspapers including 1927/1934 tour coverage; allowlisted (#5853); not cleared'
  ),
  (
    'digitalcommonwealth.org',
    'Digital Commonwealth',
    'library',
    'trusted',
    'Massachusetts Digital Commonwealth aggregated library/museum collections; swap for Veridian hosts that disallow crawl (#5853); not cleared'
  ),
  (
    'si.edu',
    'Smithsonian Institution',
    'museum',
    'trusted',
    'Smithsonian collections API domain used by existing adapter; Content-Signal search=yes on collections.si.edu; allowlisted (#5853); not cleared'
  ),
  (
    'europeana.eu',
    'Europeana',
    'archive',
    'trusted',
    'Europeana Search API domain used by existing adapter; allowlisted (#5853); not cleared'
  ),
  (
    'catalog.archives.gov',
    'National Archives Catalog',
    'institution',
    'trusted',
    'NARA Catalog API domain used by existing adapter; allowlisted (#5853); not cleared'
  );
