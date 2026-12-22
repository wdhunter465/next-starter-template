import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const wf = readFileSync('.github/workflows/ops-b2-access-logs-format.yml', 'utf8');

describe('B2 access log format workflow (#6031)', () => {
  it('is manual only, owner only, and read only', () => {
    expect(wf).toMatch(/on:\s+workflow_dispatch:/);
    expect(wf).toContain("github.actor == 'wdhunter465'");
    expect(wf).toContain('get-object');
    expect(wf).not.toMatch(/\b(put-object|delete-object|delete-objects|copy-object|put-bucket|create-bucket|s3 (cp|mv|rm|sync))\b/);
  });
  it('uses only the read-only log key', () => {
    expect(wf).toContain('secrets.B2_LOGS_KEY_ID');
    expect(wf).toContain('secrets.B2_LOGS_APP_KEY');
    expect(wf).not.toMatch(/secrets\.B2_(KEY_ID|APP_KEY)\b/);
  });
  it('posts shapes, never field values, and no IP address', () => {
    expect(wf).toContain('<ipv4>');
    expect(wf).toContain('Shape of field');
    expect(wf).not.toMatch(/print\([^)]*lines\[\d/);
    expect(wf).not.toMatch(/cat "\$RUNNER_TEMP\/log\.txt"/);
  });
});
