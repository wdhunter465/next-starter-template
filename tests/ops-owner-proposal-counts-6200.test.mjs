import { describe, expect, it } from 'vitest';
import { EXPORT_QUERIES, buildProposal } from '../scripts/migrations/content-owner-proposal-5818.mjs';
import { DEVELOPMENT_DB, parseArgs, summarise } from '../scripts/ops/owner-proposal-counts-6200.mjs';

const sample = {
  content_items: [
    { id: 1, source_owner: 'Detroit Public Library' },
    { id: 2, source_owner: 'detroit public library; Jane Q. Photographer' },
    { id: 3, source_owner: null },
  ],
  rights_evidence: [{ content_item_id: 3, rights_holder: 'Gehrig Estate' }],
  photos: [{ id: 9, rights_notes: JSON.stringify({ rights_holder: 'Unknown' }) }],
};

describe('owner proposal counts (#6289)', () => {
  it('prints counts only: no owner names and no record ids', () => {
    const out = summarise(buildProposal(sample));
    expect(out).toContain('| Records scanned | 4 |');
    expect(out).toContain('| Proposed owners | 3 |');
    for (const name of ['Detroit', 'Jane', 'Photographer', 'Estate', 'Gehrig']) expect(out).not.toContain(name);
    expect(out).not.toMatch(/content_item:|photo:/);
  });

  it('refuses anything but the Development database', () => {
    expect(parseArgs(['--db', DEVELOPMENT_DB, '--env', 'preview']).db).toBe(DEVELOPMENT_DB);
    expect(() => parseArgs(['--db', 'lgfc_lite'])).toThrow(/Production is refused/);
    expect(() => parseArgs([])).toThrow(/Production is refused/);
  });

  it('uses only the fixed SELECTs from the proposal script', () => {
    for (const sql of Object.values(EXPORT_QUERIES)) {
      expect(sql).toMatch(/^SELECT /);
      expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|REPLACE|CREATE|PRAGMA|ATTACH)\b/i);
    }
  });
});
