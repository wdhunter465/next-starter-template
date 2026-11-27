import { describe, expect, it } from 'vitest';
import { isChoosable, matchPictures, storyYears } from '../scripts/content-pipeline/match-story-pictures.mjs';

// Pictures carry a rights_status (#5467: every picture that is not blocked or copyright_restricted is used).
const pic = (id, year, extra = {}) => ({ id, year, title: '', rights_status: 'unreviewed', ...extra });
const story = (id, extra = {}) => ({ id, tag: `s${id}`, title: 'A story', text: '', event_date: null, ...extra });

describe('story picture matching (#5253)', () => {
  it('picks a 1934 picture for a 1934 story', () => {
    const out = matchPictures([story(1, { event_date: '1934-06-01', title: 'The 1934 Triple Crown season' })], [pic(10, 1927), pic(11, 1934), pic(12, 1939)]);
    expect(out[0].picture_id).toBe(11);
    expect(out[0].flagged).toBe(false);
    expect(out[0].reason).toBe('same year (1934)');
  });

  it('reads the year from the title or text when there is no event date', () => {
    expect(storyYears(story(1, { title: 'Streak ends in 1939' }))).toEqual([1939]);
    expect(storyYears(story(1, { event_date: '1925-06-01', text: 'In 1927 he' }))).toEqual([1925, 1927]);
  });

  it('uses subject words when no year matches', () => {
    const out = matchPictures([story(1, { title: 'Yankees barnstorming tour' })], [pic(10, null, { title: 'Portrait' }), pic(11, null, { teams: 'Yankees barnstorming' })]);
    expect(out[0].picture_id).toBe(11);
    expect(out[0].reason).toBe('subject words');
  });

  it('falls back to the least-used picture and flags the story', () => {
    const out = matchPictures([story(1), story(2), story(3)], [pic(10, 1930), pic(11, 1931)]);
    expect(out.map((o) => o.picture_id)).toEqual([10, 11, 10]);
    expect(out.every((o) => o.flagged)).toBe(true);
  });

  it('never proposes a blocked or copyright_restricted picture, even for an exact year match', () => {
    const out = matchPictures(
      [story(1, { event_date: '1934-01-01' })],
      [pic(10, 1934, { rights_status: 'blocked' }), pic(11, 1934, { rights_status: 'copyright_restricted' }), pic(12, 1920)],
    );
    expect(out[0].picture_id).toBe(12);
    expect(isChoosable(pic(1, 1, { rights_status: 'blocked' }))).toBe(false);
    expect(isChoosable(pic(1, 1, { rights_status: 'copyright_restricted' }))).toBe(false);
  });

  it('uses unreviewed pictures, as the site does since #5467, including one with no status at all', () => {
    expect(isChoosable(pic(1, 1934))).toBe(true);
    expect(isChoosable({ id: 2, year: 1934 })).toBe(true);
    const out = matchPictures([story(1, { event_date: '1934-01-01' })], [{ id: 10, year: 1934, title: '' }]);
    expect(out[0].picture_id).toBe(10);
  });

  it('refuses to run when every picture is blocked or restricted', () => {
    expect(() => matchPictures([story(1)], [pic(10, 1934, { rights_status: 'blocked' })])).toThrow(/no choosable pictures/);
  });

  it('is deterministic and spreads equal matches across pictures', () => {
    const stories = [story(1, { event_date: '1934-01-01' }), story(2, { event_date: '1934-02-01' })];
    const pics = [pic(10, 1934), pic(11, 1934)];
    const a = matchPictures(stories, pics);
    expect(matchPictures(stories, pics)).toEqual(a);
    expect(a.map((o) => o.picture_id)).toEqual([10, 11]);
  });
});

describe('story picture matching prefers permitted, club-owned and public-domain pictures (#5497)', () => {
  const s1934 = story(1, { event_date: '1934-06-01' });

  it('chooses a higher-ranked picture over an unreviewed one when both fit', () => {
    const pics = [pic(10, 1934, { rights_status: 'unreviewed' }), pic(11, 1934, { rights_status: 'permission_granted' }), pic(12, 1934, { rights_status: 'public_domain_candidate' })];
    const out = matchPictures([s1934], pics);
    expect(out[0].picture_id).toBe(11);
    expect(out[0].rights_rank).toBe(1);
  });

  it('ranks club-owned with permitted, then public domain, then the rest', () => {
    const club = matchPictures([s1934], [pic(10, 1934), pic(11, 1934, { rights_status: 'public_domain_candidate' }), pic(12, 1934, { rights_status: 'lgfc_owned_confirmed' })]);
    expect(club[0].picture_id).toBe(12);
    const domain = matchPictures([s1934], [pic(10, 1934), pic(11, 1934, { rights_status: 'public_domain_candidate' })]);
    expect(domain[0].picture_id).toBe(11);
    expect(domain[0].rights_rank).toBe(2);
  });

  it('still chooses an unreviewed picture when it is the only one that fits', () => {
    const out = matchPictures([s1934], [pic(10, 1934), pic(11, 1920, { rights_status: 'permission_granted' })]);
    expect(out[0].picture_id).toBe(10);
    expect(out[0].flagged).toBe(false);
    expect(out[0].rights_rank).toBe(3);
  });

  it('a higher rank that fits even weakly beats a lower rank that fits exactly (the rule as written on #5497)', () => {
    const pics = [pic(10, 1934), pic(11, 1932, { rights_status: 'permission_granted' })];
    expect(matchPictures([s1934], pics)[0].picture_id).toBe(11);
  });

  it('within a rank, the existing year score, spread and lowest id still decide', () => {
    const pics = [pic(10, 1932, { rights_status: 'permission_granted' }), pic(11, 1934, { rights_status: 'permission_granted' })];
    expect(matchPictures([s1934], pics)[0].picture_id).toBe(11);
    const same = [pic(20, 1934, { rights_status: 'permission_granted' }), pic(21, 1934, { rights_status: 'permission_granted' })];
    const out = matchPictures([s1934, story(2, { event_date: '1934-07-01' })], same);
    expect(out.map((o) => o.picture_id)).toEqual([20, 21]);
  });

  it('with no fit the default is the least-used picture of the best rank, and the story is flagged', () => {
    const pics = [pic(10, 1930), pic(11, 1931, { rights_status: 'permission_granted' }), pic(12, 1932, { rights_status: 'permission_granted' })];
    const out = matchPictures([story(1), story(2), story(3)], pics);
    expect(out.map((o) => o.picture_id)).toEqual([11, 12, 11]);
    expect(out.every((o) => o.flagged && o.rights_rank === 1)).toBe(true);
  });

  it('never chooses a blocked or restricted picture even when it is the only exact match', () => {
    const out = matchPictures([s1934], [pic(10, 1934, { rights_status: 'blocked' }), pic(11, 1900)]);
    expect(out[0].picture_id).toBe(11);
  });
});
