import { describe, expect, it } from 'vitest';
import { buildReport, renderMarkdown, summarizeConfig } from '../scripts/ops/pages-preview-check.mjs';

const project = {
  production_branch: 'main',
  source: { config: { preview_deployment_setting: 'custom', preview_branch_includes: ['development'], preview_branch_excludes: [] } },
  deployment_configs: {
    production: {
      env_vars: { ADMIN_TOKEN: { type: 'secret_text', value: 'PROD-SECRET-VALUE' } },
      d1_databases: { DB: { id: 'prod-id' } },
      r2_buckets: { BACKUPS: { name: 'bucket-x' } },
    },
    preview: {
      env_vars: {
        ADMIN_TOKEN: { type: 'secret_text', value: 'PREVIEW-SECRET-VALUE' },
        PLAIN: { type: 'plain_text', value: 'plain-visible-value' },
      },
      d1_databases: { DB: { id: 'dev-id' } },
    },
  },
};
const names = { 'prod-id': 'lgfc_lite', 'dev-id': 'lgfc-litedev' };

describe('Pages Preview check (#6333)', () => {
  it('never puts a variable value in the report', () => {
    const text = JSON.stringify(buildReport(project, names)) + renderMarkdown(buildReport(project, names), 'p');
    for (const v of ['PROD-SECRET-VALUE', 'PREVIEW-SECRET-VALUE', 'plain-visible-value']) expect(text).not.toContain(v);
  });
  it('lists names, types and missing expected variables', () => {
    const r = buildReport(project, names);
    expect(r.preview.variables.map((v) => v.name)).toEqual(['ADMIN_TOKEN', 'PLAIN']);
    expect(r.preview_expected_variables_missing).toContain('AI_REVIEW_TOKEN');
    expect(r.branch_control.preview_branch_includes).toEqual(['development']);
  });
  it('flags Preview pointing at Production D1', () => {
    const bad = structuredClone(project);
    bad.deployment_configs.preview.d1_databases.DB.id = 'prod-id';
    expect(buildReport(bad, names).preview_d1_verdict).toMatch(/WARNING/);
    expect(buildReport(project, names).preview_d1_verdict).toMatch(/OK/);
  });
  it('handles a missing Preview config and reports no R2', () => {
    const r = buildReport({ deployment_configs: {} }, {});
    expect(r.preview_d1_verdict).toBe('NO Preview D1 binding');
    expect(r.preview_r2_bound).toBe(false);
    expect(summarizeConfig(undefined).variables).toEqual([]);
  });
});
