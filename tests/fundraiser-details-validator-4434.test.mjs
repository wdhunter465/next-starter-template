import { describe, expect, it } from 'vitest';
import { expectedDates, validateRows } from '../scripts/content-pipeline/validate-fundraiser-details.mjs';

const AWARD = 'The funds award goes to the participant with the highest funds, donors or points on the leaderboard as of the close. Givebutter handles donations.';

function row(date, overrides = {}) {
  return {
    publish_date: date,
    publish_time: '10:00',
    title: `Daily details ${date}`,
    body_md: `How the fundraiser works on ${date}.`,
    ...overrides,
  };
}

function fullSet(overridesFor = {}) {
  return expectedDates().map((date) => row(date, overridesFor[date] ?? {}));
}

describe('fundraiser details validator (#4434)', () => {
  it('expects 29 consecutive dates from 2027-02-01 through 2027-03-01', () => {
    const dates = expectedDates();
    expect(dates).toHaveLength(29);
    expect(dates[0]).toBe('2027-02-01');
    expect(dates.at(-1)).toBe('2027-03-01');
    expect(dates).not.toContain('2027-02-29');
  });

  it('passes a complete set and prints the request body without sending it', () => {
    const report = validateRows(fullSet({ '2027-02-01': { body_md: AWARD } }));
    expect(report.ok).toBe(true);
    expect(report.problems).toEqual([]);
    expect(report.requests).toHaveLength(29);
    expect(report.requests[0]).toEqual({
      key: 'home.fundraiser-daily-details.2027-02-01',
      request: {
        publish_date: '2027-02-01',
        publish_time: '10:00',
        title: 'Daily details 2027-02-01',
        body_md: AWARD,
      },
    });
  });

  it('rejects a gap, a repeat, a bad time, and an empty body', () => {
    const rows = fullSet();
    rows.splice(1, 1);
    rows.push(row('2027-02-01'));
    rows[0] = row('2027-02-01', { publish_time: '09:00', body_md: '' });
    const report = validateRows(rows);
    expect(report.ok).toBe(false);
    expect(report.problems.some((problem) => problem.includes('missing publish_date 2027-02-02'))).toBe(true);
    expect(report.problems.some((problem) => problem.includes('is repeated'))).toBe(true);
    expect(report.problems.some((problem) => problem.includes('must be 10:00'))).toBe(true);
    expect(report.problems.some((problem) => problem.includes('body_md cannot be empty'))).toBe(true);
  });

  it('requires alt text and a club B2 image address', () => {
    const rows = fullSet({
      '2027-02-03': { image_url: 'https://example.com/photo.jpg' },
    });
    const report = validateRows(rows);
    expect(report.problems.some((problem) => problem.includes('image_alt is required'))).toBe(true);
    expect(report.problems.some((problem) => problem.includes('LouGehrigFanClub'))).toBe(true);
  });

  it('accepts a club B2 image when alt text is present', () => {
    const rows = fullSet({
      '2027-02-03': {
        image_url: 'https://s3.us-east-005.backblazeb2.com/LouGehrigFanClub/fundraiser/photo.jpg',
        image_alt: 'A black-and-white photo of Lou Gehrig.',
      },
    });
    const report = validateRows(rows);
    expect(report.ok).toBe(true);
    expect(report.requests.find((item) => item.request.publish_date === '2027-02-03')?.request.image_url).toContain('/LouGehrigFanClub/');
  });

  it('rejects a forbidden claim unless the allow-list cites that exact sentence', () => {
    const rows = fullSet({ '2027-02-04': { body_md: 'This gift is 100% of the donation.' } });
    expect(validateRows(rows).ok).toBe(false);
    const allowed = validateRows(rows, [
      { publish_date: '2027-02-04', sentence: 'This gift is 100% of the donation.' },
    ]);
    expect(allowed.ok).toBe(true);
  });

  it('rejects member data and award wording outside the approved sentence', () => {
    const rows = fullSet({
      '2027-02-05': { body_md: 'Email the winner at fan@example.com. The prize is a random drawing.' },
    });
    const report = validateRows(rows);
    expect(report.problems.some((problem) => problem.includes('member data'))).toBe(true);
    expect(report.problems.some((problem) => problem.includes('highest funds, donors or points'))).toBe(true);
    expect(report.problems.some((problem) => problem.includes('another way of choosing'))).toBe(true);
  });
});
