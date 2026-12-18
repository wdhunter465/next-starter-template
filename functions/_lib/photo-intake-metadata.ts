/**
 * #6171: collection-time metadata for bulk photo intake.
 * Year and place are usually known when a photo is collected; capture them then.
 * `year_unknown=1` records an explicit "no year at source" instead of leaving it silently blank.
 */

export const YEAR_UNKNOWN_TAG = 'year:unknown';

export type IntakeMetadata = {
  year: number | null;
  yearUnknown: boolean;
  title: string | null;
  location: string | null;
  people: string | null;
  teams: string | null;
};

export type IntakeMetadataResult =
  | { ok: true; value: IntakeMetadata }
  | { ok: false; error: string; code: 'invalid_year' | 'year_conflict' };

function field(form: FormData, name: string, max: number): string | null {
  const v = form.get(name);
  if (typeof v !== 'string') return null;
  const t = v.trim().slice(0, max);
  return t === '' ? null : t;
}

export function readIntakeMetadata(form: FormData): IntakeMetadataResult {
  const yearRaw = field(form, 'year', 8);
  const yearUnknown = field(form, 'year_unknown', 4) === '1';

  let year: number | null = null;
  if (yearRaw !== null) {
    if (!/^\d{4}$/.test(yearRaw)) {
      return { ok: false, error: 'year must be a four-digit year.', code: 'invalid_year' };
    }
    year = Number(yearRaw);
    if (year < 1850 || year > 2100) {
      return { ok: false, error: 'year must be between 1850 and 2100.', code: 'invalid_year' };
    }
  }
  if (year !== null && yearUnknown) {
    return {
      ok: false,
      error: 'Send either year or year_unknown, not both.',
      code: 'year_conflict',
    };
  }

  return {
    ok: true,
    value: {
      year,
      yearUnknown,
      title: field(form, 'title', 255),
      location: field(form, 'location', 255),
      people: field(form, 'people', 500),
      teams: field(form, 'teams', 255),
    },
  };
}
