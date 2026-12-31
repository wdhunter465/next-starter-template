import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const wf = readFileSync('.github/workflows/ops-d1-use-decision-readback.yml', 'utf8');

describe('D1 use-decision read-back workflow (#6278)', () => {
  it('runs only fixed SELECT statements: no write keyword in any SQL string', () => {
    const sql = [...wf.matchAll(/^\s+Q[12]="([^"]+)"/gm)].map((m) => m[1]);
    expect(sql.length).toBeGreaterThanOrEqual(4);
    for (const q of sql) {
      expect(q).toMatch(/^SELECT /);
      expect(q).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|REPLACE|CREATE|PRAGMA|ATTACH)\b/i);
    }
  });

  it('takes no free-text SQL input and never puts an input into SQL', () => {
    expect(wf).not.toMatch(/inputs\.(sql|query|command)/i);
    expect(wf).toMatch(/report:[\s\S]*type: choice/);
    expect(wf).toContain('--command "$Q"');
    expect(wf).not.toMatch(/--command "[^"]*\$\{?(ISSUE|TARGET|REPORT)/);
    expect(wf).not.toMatch(/--file/);
  });

  it('checks the issue number is digits only and requires confirm', () => {
    expect(wf).toContain('*[!0-9]*');
    expect(wf).toContain('"$CONFIRM" != "confirm"');
  });

  it('runs the Prod vs Dev identity check before any D1 read', () => {
    const identity = wf.indexOf('d1_prod_dev_identity_check.mjs');
    const firstRead = wf.indexOf('wrangler d1 execute');
    expect(identity).toBeGreaterThan(0);
    expect(identity).toBeLessThan(firstRead);
  });

  it('is limited to the repository owner actor and read-only token permissions', () => {
    expect(wf).toContain("github.actor == 'wdhunter465'");
    expect(wf).toMatch(/permissions:\n  contents: read\n  issues: write/);
  });

  it('shadow-daily-report only exports one table and runs the read-only report script (#6285)', () => {
    expect(wf).toContain('shadow-daily-report');
    expect(wf).toContain('--table use_decision_shadow_log');
    expect(wf).toContain('node scripts/ops/use-decision-shadow-report-5786.mjs');
    expect(wf).toContain('--load-sql "$RUNNER_TEMP/shadow-log.sql"');
    expect(wf).not.toMatch(/use-decision-shadow-report-5786\.mjs[^\n]*--(apply|clear|update|delete|remote)/);
    const exportAt = wf.indexOf('wrangler d1 export');
    expect(exportAt).toBeGreaterThan(wf.indexOf('d1_prod_dev_identity_check.mjs'));
  });
});

describe('owner-proposal-counts mode (#6289)', () => {
  it('is Development only and runs the counts-only script with no free-text SQL', () => {
    expect(wf).toContain('owner-proposal-counts');
    expect(wf).toContain('"$TARGET" != "development"');
    expect(wf).toContain('node scripts/ops/owner-proposal-counts-6200.mjs --db lgfc-litedev --env preview');
    const modeAt = wf.indexOf('"$REPORT" = "owner-proposal-counts"');
    expect(modeAt).toBeGreaterThan(wf.indexOf('d1_prod_dev_identity_check.mjs'));
  });
});

describe('social-photo-pool report (#6294)', () => {
  it('is a fixed read-only SELECT of photo ids and metadata, using the public-display rights rule', () => {
    expect(wf).toContain('social-photo-pool');
    const block = wf.slice(wf.indexOf('social-photo-pool)'), wf.indexOf('*) echo "unknown report"'));
    const q = /Q1="([^"]+)"/.exec(block)?.[1] ?? '';
    expect(q).toMatch(/^SELECT id, /);
    expect(q).toContain("NOT IN ('blocked', 'copyright_restricted')");
    expect(q).toContain('Luckiest Man');
    expect(q).toContain('Jonathan Eig');
    expect(q).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|REPLACE|CREATE|PRAGMA|ATTACH)\b/i);
  });
});

describe('parity-report mode (#6201)', () => {
  it('is Development only, exports D1, and runs the read-only parity script', () => {
    expect(wf).toContain('parity-report');
    expect(wf).toContain('"$REPORT" = "parity-report"');
    expect(wf).toContain('parity-report runs on development only');
    expect(wf).toContain('node scripts/migrations/use-decision-parity-report-5786.mjs');
    expect(wf).toContain('--load-sql "$RUNNER_TEMP/parity-export.sql"');
    expect(wf).not.toMatch(/use-decision-parity-report-5786\.mjs[^\n]*--(apply|write|remote)/);
    const modeAt = wf.indexOf('"$REPORT" = "parity-report"');
    const exportAt = wf.indexOf('parity-export.sql');
    expect(modeAt).toBeGreaterThan(wf.indexOf('d1_prod_dev_identity_check.mjs'));
    expect(exportAt).toBeGreaterThan(modeAt);
    const block = wf.slice(modeAt, wf.indexOf('"$REPORT" = "social-shadow-check"'));
    expect(block).toContain('wrangler d1 export');
    expect(block).not.toMatch(/parity-report-5786\.mjs[\s\S]*--(apply|write)/);
    expect(block).not.toMatch(/--command/);
  });
});

describe('story-library-count report (#6134)', () => {
  it('is a fixed read-only count: grouped numbers only, no text and no ids', () => {
    const start = wf.indexOf('story-library-count)');
    expect(start).toBeGreaterThan(-1);
    const block = wf.slice(start, wf.indexOf('parity-count-production)'));
    const queries = [...block.matchAll(/Q[12]="([^"]+)"/g)].map((m) => m[1]);
    expect(queries.length).toBe(2);
    for (const q of queries) {
      expect(q).toMatch(/^SELECT /);
      expect(q).toContain('COUNT(*)');
      expect(q).toContain('GROUP BY');
      expect(q).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|REPLACE|CREATE|PRAGMA|ATTACH)\b/i);
      expect(q).not.toMatch(/\b(tag|title|source_url|review_notes)\b/);
      expect(q).toContain('content_inventory');
    }
  });
});

describe('parity-count-production report (#6201)', () => {
  it('is Production only and lists ids and counts for stories and photos with no decision row', () => {
    expect(wf).toContain('parity-count-production');
    expect(wf).toContain('parity-count-production runs on production only');
    const start = wf.indexOf('parity-count-production)');
    expect(start).toBeGreaterThan(-1);
    const block = wf.slice(start, wf.indexOf('*) echo "unknown report"'));
    const queries = [...block.matchAll(/Q[12]="([^"]+)"/g)].map((m) => m[1]);
    expect(queries.length).toBe(2);
    expect(queries[0]).toContain('COUNT(*)');
    expect(queries[0]).toContain('GROUP BY');
    expect(queries[1]).toContain('asset_id');
    for (const q of queries) {
      expect(q).toMatch(/^SELECT /);
      expect(q).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|REPLACE|CREATE|PRAGMA|ATTACH)\b/i);
      expect(q).not.toMatch(/\b(title|text|source_url|description|review_notes|tag)\b/);
      expect(q).toContain('content_use_decision');
      expect(q).toContain('content_inventory');
      expect(q).toContain('photos');
      expect(q).toContain("'stories'");
      expect(q).toContain("'story-library'");
      expect(q).toContain("'photos'");
      expect(q).toContain("'social'");
      expect(q).toContain('canonical = 1');
      expect(q).toContain("status = 'published'");
    }
  });
});

describe('social-shadow-check report (#6209)', () => {
  it('is Production only, fixed SELECT, ids and counts only, and reads queue files without writing D1', () => {
    expect(wf).toContain('social-shadow-check');
    expect(wf).toContain('social-shadow-check runs on production only');
    const start = wf.indexOf('"$REPORT" = "social-shadow-check"');
    expect(start).toBeGreaterThan(-1);
    const block = wf.slice(start, wf.indexOf('Q1=""'));
    const queries = [...block.matchAll(/Q[123]="([^"]+)"/g)].map((m) => m[1]);
    expect(queries.length).toBe(3);
    for (const q of queries) {
      expect(q).toMatch(/^SELECT /);
      expect(q).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|REPLACE|CREATE|PRAGMA|ATTACH)\b/i);
      expect(q).not.toMatch(/\b(title|text|source_url|description|review_notes|notes)\b/);
    }
    expect(queries[0]).toContain('COUNT(*)');
    expect(queries[0]).toContain('GROUP BY');
    expect(queries[1]).toContain('asset_id');
    expect(queries[1]).toContain('content_use_decision');
    expect(queries[2]).toContain('story_tag');
    expect(block).toContain('data/social-post-queue.json');
    expect(block).toContain('data/social-2027-schedule-draft.json');
    expect(block).not.toMatch(/social-shadow-check-5786\.mjs/);
    expect(block).not.toMatch(/--apply|--write/);
    expect(start).toBeGreaterThan(wf.indexOf('d1_prod_dev_identity_check.mjs'));
  });
});
