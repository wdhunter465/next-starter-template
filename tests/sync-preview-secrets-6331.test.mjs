import { describe, expect, it } from 'vitest';
import {
  ALLOWED_PREVIEW_SECRETS,
  FORBIDDEN_PREVIEW_SECRETS,
  planPreviewSecrets,
} from '../scripts/ops/sync-preview-secrets-to-pages.mjs';

describe('Preview secrets sync (#6331)', () => {
  it('never allowlists a live credential', () => {
    for (const name of FORBIDDEN_PREVIEW_SECRETS) expect(ALLOWED_PREVIEW_SECRETS).not.toContain(name);
  });
  it('reports present and missing names without returning values', () => {
    const plan = planPreviewSecrets({ PREVIEW_ADMIN_EMAILS: ' a@b.c ', PREVIEW_AI_REVIEW_TOKEN: '   ' });
    expect(plan.present).toEqual(['ADMIN_EMAILS']);
    expect(plan.missing).toContain('AI_REVIEW_TOKEN');
    expect(JSON.stringify(plan)).not.toContain('a@b.c');
  });
  it('refuses a forbidden name even if passed in', () => {
    expect(() => planPreviewSecrets({}, ['GIVEBUTTER_API_KEY'])).toThrow();
  });
  it('ignores PREVIEW_ secrets that are not allowlisted', () => {
    const plan = planPreviewSecrets({ PREVIEW_GIVEBUTTER_API_KEY: 'x' });
    expect(plan.present).toEqual([]);
  });
});
