import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const wf = readFileSync('.github/workflows/ops-b2-access-logs-list.yml', 'utf8');

describe('B2 access logs listing workflow (#6025)', () => {
  it('is manual only, restricted to the owner, and read only', () => {
    expect(wf).toMatch(/on:\s+workflow_dispatch:/);
    expect(wf).toContain("github.actor == 'wdhunter465'");
    expect(wf).toContain('list-objects-v2');
    expect(wf).not.toMatch(/\b(put-object|delete-object|delete-objects|copy-object|put-bucket|create-bucket|s3 (cp|mv|rm|sync)|get-object)\b/);
  });

  it('uses only the read-only log key and never the photo-bucket key', () => {
    expect(wf).toContain('secrets.B2_LOGS_KEY_ID');
    expect(wf).toContain('secrets.B2_LOGS_APP_KEY');
    expect(wf).not.toMatch(/secrets\.B2_(KEY_ID|APP_KEY)\b/);
  });

  it('prints no secret and removes the account id from the key it shows', () => {
    expect(wf).toContain('<account>');
    expect(wf).not.toMatch(/echo[^\n]*\$\{?(AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY)/);
    expect(wf).toContain('case "$ISSUE" in');
  });
});
