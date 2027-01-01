import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { decisionSql, loadBatch, sqlString, GRANT_NOTE } from '../scripts/ops/upload-photo-batch.mjs';

describe('photo batch upload (#6416)', () => {
  it('loads the Commerce Courier batch and every file exists', () => {
    const { dir, batch } = loadBatch('2027-01-01-commerce-courier-1920');
    expect(batch.photos).toHaveLength(4);
    for (const p of batch.photos) expect(existsSync(`${dir}/${p.file}`)).toBe(true);
  });
  it('rejects a bad batch id', () => {
    expect(() => loadBatch('../etc')).toThrow();
  });
  it('sets the temporary approved state (pending/granted) with a note and skips minors and removal-flagged rows', () => {
    const sql = decisionSql(12);
    expect(sql).toContain("written_permission = 'pending'");
    expect(sql).toContain("interim_status = 'granted'");
    expect(sql).toContain('identifies_minor = 0');
    expect(sql).toContain('removal_flagged_at IS NULL');
    expect(sql).toContain(GRANT_NOTE);
  });
  it('escapes quotes', () => {
    expect(sqlString("a'b")).toBe("'a''b'");
  });
});
