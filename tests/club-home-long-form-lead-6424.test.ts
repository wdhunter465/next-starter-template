import { describe, expect, it } from 'vitest';
import { isLongFormStory, pickLeadStory } from '../functions/_lib/content-inventory-club-home';

const NOW = new Date('2027-01-01T15:00:00Z');
const LONG = 'x'.repeat(500);
const row = (id: number, extra: Record<string, unknown> = {}) =>
  ({ id, story_type: 'brief', text: 'short fact', priority: 0, feature_weight: 1, usage_count: 0, canonical: 1, last_featured: null, ...extra }) as any;

describe('club home lead is long-form (#6424)', () => {
  it('classifies long-form by type or by length', () => {
    expect(isLongFormStory(row(1, { story_type: 'primary' }))).toBe(true);
    expect(isLongFormStory(row(2, { story_type: 'secondary' }))).toBe(true);
    expect(isLongFormStory(row(3, { text: LONG }))).toBe(true);
    expect(isLongFormStory(row(4))).toBe(false);
  });

  it('keeps a long article in the lead even when every long article is inside the cooldown', () => {
    const recent = '2026-12-30 11:07:38';
    const rows = [
      row(9401, { story_type: 'primary', text: LONG, last_featured: recent, usage_count: 4 }),
      row(9402, { story_type: 'secondary', text: LONG, last_featured: recent, usage_count: 4 }),
      row(9433),
      row(9434),
    ];
    const lead = pickLeadStory(rows, NOW);
    expect([9401, 9402]).toContain(lead?.id);
  });

  it('rotates to a rested long article when one is outside the cooldown', () => {
    const rows = [
      row(9401, { story_type: 'primary', text: LONG, last_featured: '2026-12-30 11:07:38', usage_count: 4 }),
      row(9423, { text: LONG, last_featured: null, usage_count: 0 }),
      row(9433),
    ];
    expect(pickLeadStory(rows, NOW)?.id).toBe(9423);
  });

  it('falls back to a short story only when there is no long-form story', () => {
    expect(pickLeadStory([row(9433), row(9434)], NOW)).not.toBeNull();
    expect(pickLeadStory([], NOW)).toBeNull();
  });
});
