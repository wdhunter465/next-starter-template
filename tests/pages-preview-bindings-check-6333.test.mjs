import { describe, expect, it } from 'vitest';
import {
  DEVELOPMENT_D1,
  PRODUCTION_D1,
  buildReport,
  previewD1Verdict,
  renderMarkdown,
  summarizeBindings,
} from '../scripts/ops/pages-preview-bindings-check-6333.mjs';

const project = {
  deployment_configs: {
    production: {
      env_vars: { ADMIN_TOKEN: { type: 'secret_text', value: 'PROD-SECRET-VALUE' } },
      d1_databases: { DB: { id: PRODUCTION_D1.id } },
      r2_buckets: { BACKUPS: { name: 'bucket-x' } },
    },
    preview: {
      env_vars: { PLAIN: { type: 'plain_text', value: 'plain-visible-value' } },
      d1_databases: { DB: { id: DEVELOPMENT_D1.id } },
    },
  },
};

describe('Pages bindings check (#6333)', () => {
  it('never puts a variable value in the report', () => {
    const r = buildReport(project);
    const text = JSON.stringify(r) + renderMarkdown(r, 'p');
    for (const v of ['PROD-SECRET-VALUE', 'plain-visible-value']) expect(text).not.toContain(v);
  });
  it('passes when Preview DB is Development and Production DB is Production', () => {
    const r = buildReport(project);
    expect(r.preview_d1_verdict).toMatch(/^OK/);
    expect(r.production_d1_ok).toBe(true);
  });
  it('flags Preview pointing at Production, an unknown id, and a missing binding', () => {
    expect(previewD1Verdict([{ binding: 'DB', id: PRODUCTION_D1.id }])).toMatch(/^WARNING/);
    expect(previewD1Verdict([{ binding: 'DB', id: 'other' }])).toMatch(/^UNEXPECTED/);
    expect(previewD1Verdict([])).toBe('NO Preview DB binding');
  });
  it('handles a missing config and lists R2 buckets', () => {
    expect(summarizeBindings(undefined)).toEqual({ d1: [], r2: [], kv: [] });
    expect(buildReport(project).production.r2).toEqual([{ binding: 'BACKUPS', bucket: 'bucket-x' }]);
  });
});
