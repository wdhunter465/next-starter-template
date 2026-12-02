import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  REEL_PHOTO_COUNT, newYorkParts, selectDueReels, selectRenderableReels, validateReel, validateReelQueue,
} from '../scripts/ops/social-reel-queue.mjs';

const FOOTER = 'Explore his story with the Lou Gehrig Fan Club:\nhttps://lougehrigfanclub.com';
const postQueue = {
  footer_required: FOOTER,
  lateness_hours: 4,
  rights_cleared_photo_ids: [101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111],
  held_photo_ids: [111],
};
const T = (s) => Date.parse(s);

function reel(over = {}) {
  return {
    id: '2026-12-10-reel',
    publish_at: '2026-12-10T10:00:00-05:00',
    theme: 'Gehrig by season',
    caption: `Ten photos from Lou Gehrig's career.\n\n${FOOTER}`,
    photo_ids: [101, 102, 103, 104, 105, 106, 107, 108, 109, 110],
    alt_texts: Array.from({ length: 10 }, (_, i) => `Alt text ${i + 1}`),
    seconds_per_photo: 3,
    platforms: ['facebook', 'instagram', 'x'],
    photo_post: 'also',
    status: 'approved',
    ...over,
  };
}
const problemsOf = (over) => validateReel(reel(over), postQueue);

describe('reel queue files', () => {
  it('the shipped reel queue is valid against the real post queue', () => {
    const reels = JSON.parse(readFileSync('data/social-reel-queue.json', 'utf8'));
    const posts = JSON.parse(readFileSync('data/social-post-queue.json', 'utf8'));
    expect(validateReelQueue(reels, posts)).toEqual([]);
    expect(reels.reels).toEqual([]);
  });
});

describe('validateReel', () => {
  it('accepts a complete reel and an empty queue', () => {
    expect(problemsOf({})).toEqual([]);
    expect(validateReelQueue({ reels: [] }, postQueue)).toEqual([]);
    expect(validateReelQueue({ reels: [reel(), reel({ id: '2026-12-17-reel', publish_at: '2026-12-17T10:00:00-05:00' })] }, postQueue)).toEqual([]);
  });

  it('reads the New York weekday and date, across the clock change', () => {
    expect(newYorkParts(T('2026-12-10T15:00:00Z'))).toMatchObject({ weekday: 'Thu', date: '2026-12-10', hour: 10, minute: 0 });
    expect(newYorkParts(T('2026-07-09T14:00:00Z'))).toMatchObject({ weekday: 'Thu', date: '2026-07-09', hour: 10, minute: 0 });
  });

  it('rejects a reel that is not on a Thursday or not at 10:00 New York', () => {
    expect(problemsOf({ id: '2026-12-09-reel', publish_at: '2026-12-09T10:00:00-05:00' }).join('\n')).toContain('Wed in New York');
    expect(problemsOf({ publish_at: '2026-12-10T11:00:00-05:00' }).join('\n')).toContain('10:00 America/New_York');
    expect(problemsOf({ publish_at: '2026-12-10T10:00:00' }).join('\n')).toContain('UTC offset');
  });

  it('rejects an id that is not <date>-reel or does not match the publish date', () => {
    expect(problemsOf({ id: 'thursday' }).join('\n')).toContain('YYYY-MM-DD-reel');
    expect(problemsOf({ id: '2026-12-03-reel' }).join('\n')).toContain('does not match publish_at date 2026-12-10');
  });

  it('needs exactly 10 distinct photos, each cleared and not held', () => {
    expect(problemsOf({ photo_ids: [101, 102, 103] }).join('\n')).toContain(`exactly ${REEL_PHOTO_COUNT} photos (found 3)`);
    expect(problemsOf({ photo_ids: [...reel().photo_ids, 101] }).join('\n')).toContain('exactly 10 photos (found 11)');
    expect(problemsOf({ photo_ids: [101, 101, 103, 104, 105, 106, 107, 108, 109, 110] }).join('\n')).toContain('photo 101 is repeated');
    expect(problemsOf({ photo_ids: [101, 102, 103, 104, 105, 106, 107, 108, 109, 111] }).join('\n')).toContain('photo 111 is held');
    expect(problemsOf({ photo_ids: [101, 102, 103, 104, 105, 106, 107, 108, 109, 999] }).join('\n')).toContain('photo 999 is not on the rights-cleared list');
    expect(problemsOf({ photo_ids: undefined }).join('\n')).toContain('found none');
  });

  it('needs one non-empty alt text per photo', () => {
    expect(problemsOf({ alt_texts: ['a'] }).join('\n')).toContain('exactly 10 texts');
    const alts = reel().alt_texts;
    alts[4] = '  ';
    expect(problemsOf({ alt_texts: alts }).join('\n')).toContain('alt_texts[4] is required');
  });

  it('needs the required footer, a theme, and an X caption within the limit when X is listed', () => {
    expect(problemsOf({ caption: 'No footer here.' }).join('\n')).toContain('required footer');
    expect(problemsOf({ theme: ' ' }).join('\n')).toContain('theme is required');
    const long = `${'x'.repeat(260)}\n\n${FOOTER}`;
    expect(problemsOf({ caption: long }).join('\n')).toContain('over 280');
    expect(problemsOf({ caption: long, platforms: ['facebook', 'instagram'] })).toEqual([]);
  });

  it('checks platforms, photo_post, status and seconds_per_photo', () => {
    expect(problemsOf({ platforms: ['facebook', 'pinterest'] }).join('\n')).toContain('unknown reel platform pinterest');
    expect(problemsOf({ platforms: [] }).join('\n')).toContain('platforms is required');
    expect(problemsOf({ photo_post: 'maybe' }).join('\n')).toContain('photo_post must be also or replace');
    expect(problemsOf({ status: 'skipped' }).join('\n')).toContain('status must be draft or approved');
    expect(problemsOf({ seconds_per_photo: 1 }).join('\n')).toContain('seconds_per_photo');
    expect(problemsOf({ seconds_per_photo: 2.5 }).join('\n')).toContain('seconds_per_photo');
  });

  it('rejects a repeated id or two reels on one date, and a malformed queue', () => {
    const dup = validateReelQueue({ reels: [reel(), reel()] }, postQueue).join('\n');
    expect(dup).toContain('duplicate reel id');
    expect(dup).toContain('two reels on 2026-12-10');
    expect(validateReelQueue(null, postQueue)).toEqual(['reel queue is not an object']);
    expect(validateReelQueue({ reels: 'x' }, postQueue)).toEqual(['reels must be an array']);
  });
});

describe('selecting reels', () => {
  const queue = { reels: [reel(), reel({ id: '2026-12-17-reel', publish_at: '2026-12-17T10:00:00-05:00', status: 'draft' }), reel({ id: '2026-12-24-reel', publish_at: '2026-12-24T10:00:00-05:00' })] };

  it('due: approved, time arrived, inside the lateness window only', () => {
    expect(selectDueReels(queue, T('2026-12-10T14:59:00Z'), 4)).toEqual([]);
    expect(selectDueReels(queue, T('2026-12-10T15:00:00Z'), 4).map((r) => r.id)).toEqual(['2026-12-10-reel']);
    expect(selectDueReels(queue, T('2026-12-10T19:00:00Z'), 4).map((r) => r.id)).toEqual(['2026-12-10-reel']);
    expect(selectDueReels(queue, T('2026-12-10T19:01:00Z'), 4)).toEqual([]);
    expect(selectDueReels(queue, T('2026-12-17T15:30:00Z'), 4)).toEqual([]);
  });

  it('renderable: approved reels due within the next window, or still inside the lateness window', () => {
    expect(selectRenderableReels(queue, T('2026-12-08T15:00:00Z'), 48, 4).map((r) => r.id)).toEqual(['2026-12-10-reel']);
    expect(selectRenderableReels(queue, T('2026-12-07T14:00:00Z'), 48, 4)).toEqual([]);
    expect(selectRenderableReels(queue, T('2026-12-10T16:00:00Z'), 48, 4).map((r) => r.id)).toEqual(['2026-12-10-reel']);
    expect(selectRenderableReels(queue, T('2026-12-10T20:00:00Z'), 48, 4)).toEqual([]);
    expect(selectRenderableReels(queue, T('2026-12-16T15:00:00Z'), 48, 4)).toEqual([]);
  });
});
