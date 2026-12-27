// @vitest-environment node
// Social metrics sync (#6348): append-only copy from the data branch to main's data directory.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { appendRows, loadRows } from '../scripts/ops/social-metrics-collect.mjs';
import { syncRows } from '../scripts/ops/social-metrics-sync.mjs';

const row = (o = {}) => ({
  week_start: '2026-12-14', data_through: '2026-12-27', platform: 'facebook', source: 'buffer',
  posts: 7, impressions: 100, reactions: 5, comments: 0, clicks: 1, saves: null, reposts: 0, engagement_rate: 6, ...o,
});
const tmp = () => mkdtempSync(join(tmpdir(), 'sync-'));

describe('syncRows', () => {
  it('adds new rows once and skips them the second time', () => {
    const from = tmp();
    const to = tmp();
    appendRows([row(), row({ platform: 'x' })], from);
    expect(syncRows(from, to)).toEqual({ read: 2, added: 2, skipped: 0, invalid: 0 });
    expect(syncRows(from, to)).toEqual({ read: 2, added: 0, skipped: 2, invalid: 0 });
    expect(loadRows(to).rows).toHaveLength(2);
  });
  it('keeps rows already on main untouched and adds a later reading of the same week', () => {
    const from = tmp();
    const to = tmp();
    appendRows([row({ data_through: '2026-12-20', posts: 6 })], to);
    const before = readFileSync(join(to, '2026-12.jsonl'), 'utf8');
    appendRows([row()], from);
    expect(syncRows(from, to).added).toBe(1);
    expect(readFileSync(join(to, '2026-12.jsonl'), 'utf8').startsWith(before)).toBe(true);
  });
  it('reports nothing to do for an empty source', () => {
    expect(syncRows(tmp(), tmp())).toEqual({ read: 0, added: 0, skipped: 0, invalid: 0 });
  });
});
