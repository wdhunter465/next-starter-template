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
});
