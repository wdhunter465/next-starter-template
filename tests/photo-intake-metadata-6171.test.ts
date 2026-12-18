// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { readIntakeMetadata, YEAR_UNKNOWN_TAG } from '../functions/_lib/photo-intake-metadata';

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

describe('readIntakeMetadata (#6171)', () => {
  it('returns nulls when nothing is supplied', () => {
    const r = readIntakeMetadata(form({}));
    expect(r).toEqual({
      ok: true,
      value: { year: null, yearUnknown: false, title: null, location: null, people: null, teams: null },
    });
  });

  it('reads year, title, location, people and teams, trimmed', () => {
    const r = readIntakeMetadata(
      form({ year: '1927', title: ' Program ', location: 'Oakland, CA', people: 'Babe Ruth, Lou Gehrig', teams: 'Yankees' }),
    );
    expect(r).toMatchObject({
      ok: true,
      value: { year: 1927, title: 'Program', location: 'Oakland, CA', people: 'Babe Ruth, Lou Gehrig', teams: 'Yankees' },
    });
  });

  it('records an explicit unknown year', () => {
    const r = readIntakeMetadata(form({ year_unknown: '1' }));
    expect(r).toMatchObject({ ok: true, value: { year: null, yearUnknown: true } });
    expect(YEAR_UNKNOWN_TAG).toBe('year:unknown');
  });

  it('rejects a malformed or out-of-range year', () => {
    for (const year of ['27', 'abcd', '1700', '2200']) {
      expect(readIntakeMetadata(form({ year }))).toMatchObject({ ok: false, code: 'invalid_year' });
    }
  });

  it('rejects year together with year_unknown', () => {
    expect(readIntakeMetadata(form({ year: '1927', year_unknown: '1' }))).toMatchObject({
      ok: false,
      code: 'year_conflict',
    });
  });
});
