import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  classifyPosts,
  validatePost,
  validateQueue,
  validateScheduleDraft,
} from '../scripts/ops/social-post-queue.mjs';

const real = JSON.parse(readFileSync('data/social-post-queue.json', 'utf8'));
const scheduleDraft = JSON.parse(readFileSync('data/social-2027-schedule-draft.json', 'utf8'));
const footer = real.footer_required;

const queue = () => ({
  lateness_hours: 4,
  rights_cleared_photo_ids: [1, 2],
  held_photo_ids: [9],
  footer_required: footer,
  social_excluded_source_terms: ['Luckiest Man', 'Jonathan Eig'],
  posts: [],
});
const post = (over = {}) => ({
  id: 'p1',
  publish_at: '2026-11-09T10:00:00-05:00',
  text: `A fact.\n\n${footer}`,
  photo_id: 1,
  alt_text: 'A photo',
  platforms: ['x', 'facebook'],
  sources: 'SABR',
  status: 'approved',
  ...over,
});
const scheduleRow = (over = {}) => ({
  date: '2027-04-01',
  platform: 'facebook',
  content_source_id: 'd1:story:example',
  content_title: 'An allowed story',
  channel_eligibility: ['x', 'facebook', 'instagram', 'pinterest', 'website'],
  ...over,
});

describe('social post queue', () => {
  it('accepts the committed queue', () => {
    expect(validateQueue(real)).toEqual([]);
  });

  it('accepts a valid post', () => {
    expect(validatePost(post(), queue())).toEqual([]);
  });

  it('rejects missing alt text', () => {
    expect(validatePost(post({ alt_text: ' ' }), queue()).join()).toMatch(/alt_text/);
  });

  it('rejects text over 280 characters', () => {
    expect(validatePost(post({ text: `${'a'.repeat(260)}\n\n${footer}` }), queue()).join()).toMatch(/over 280/);
  });

  it('rejects a missing footer', () => {
    expect(validatePost(post({ text: 'No footer' }), queue()).join()).toMatch(/footer/);
  });

  it('rejects a photo not on the cleared list and a held photo', () => {
    expect(validatePost(post({ photo_id: 5 }), queue()).join()).toMatch(/not on the rights-cleared list/);
    expect(validatePost(post({ photo_id: 9 }), queue()).join()).toMatch(/held/);
  });

  it('rejects an unknown platform and a time without an offset', () => {
    expect(validatePost(post({ platforms: ['myspace'] }), queue()).join()).toMatch(/unknown platform/);
    expect(validatePost(post({ publish_at: '2026-11-09T10:00:00' }), queue()).join()).toMatch(/offset/);
  });

  it('rejects a duplicate id', () => {
    const q = queue();
    q.posts = [post(), post()];
    expect(validateQueue(q).join()).toMatch(/duplicate id/);
  });

  it('lets a photo repeat only after the minimum gap (Product Authority, 2026-11-12)', () => {
    const q = { ...queue(), photo_reuse_min_gap_days: 4 };
    q.posts = [
      post({ id: 'a', publish_at: '2026-11-09T10:00:00-05:00' }),
      post({ id: 'b', publish_at: '2026-11-12T10:00:00-05:00' }),
    ];
    expect(validateQueue(q).join()).toMatch(/b: photo 1 is used again within 4 days/);
    q.posts[1] = post({ id: 'b', publish_at: '2026-11-13T10:00:00-05:00' });
    expect(validateQueue(q)).toEqual([]);
  });

  it('from photo_reuse_gap_from_date a photo may not repeat within 90 days; earlier posts keep the short gap (#6294)', () => {
    const q = { ...queue(), photo_reuse_min_gap_days: 4, photo_reuse_gap_from_date: '2026-12-23', photo_reuse_gap_days_after: 90 };
    q.posts = [
      post({ id: 'old1', publish_at: '2026-12-10T10:00:00-05:00' }),
      post({ id: 'old2', publish_at: '2026-12-15T10:00:00-05:00' }),
      post({ id: 'new1', photo_id: 2, publish_at: '2026-12-23T10:00:00-05:00' }),
    ];
    expect(validateQueue(q)).toEqual([]);
    q.posts.push(post({ id: 'new2', photo_id: 2, publish_at: '2027-03-01T10:00:00-05:00' }));
    expect(validateQueue(q).join()).toMatch(/new2: photo 2 is used again within 90 days/);
    q.posts[3] = post({ id: 'new2', photo_id: 2, publish_at: '2027-03-24T10:00:00-04:00' });
    expect(validateQueue(q)).toEqual([]);
  });

  it('the real queue repeats no photo within 90 days from 2026-12-23 and no photo at all after that date (#6294)', () => {
    expect(real.photo_reuse_gap_days_after).toBe(90);
    const after = real.posts.filter((p) => p.publish_at.slice(0, 10) >= real.photo_reuse_gap_from_date);
    expect(after.length).toBeGreaterThan(90);
    expect(new Set(after.map((p) => p.photo_id)).size).toBe(after.length);
    expect(after.every((p) => p.alt_text.trim().length > 0)).toBe(true);
  });

  it('checks the gap in time order, not file order', () => {
    const q = { ...queue(), photo_reuse_min_gap_days: 4 };
    q.posts = [
      post({ id: 'later', publish_at: '2026-11-12T10:00:00-05:00' }),
      post({ id: 'earlier', publish_at: '2026-11-10T10:00:00-05:00' }),
    ];
    expect(validateQueue(q).join()).toMatch(/later: photo 1 is used again/);
  });

  it('keeps Instagram off photos outside its aspect-ratio limits', () => {
    const q = { ...queue(), instagram_ok_photo_ids: [2] };
    q.posts = [post({ id: 'tall', photo_id: 1, platforms: ['x', 'instagram'] })];
    expect(validateQueue(q).join()).toMatch(/tall: photo 1 is outside Instagram's aspect-ratio limits/);
    q.posts = [post({ id: 'fits', photo_id: 2, platforms: ['x', 'instagram'] }), post({ id: 'tallNoIg', photo_id: 1, publish_at: '2026-11-10T10:00:00-05:00' })];
    expect(validateQueue(q)).toEqual([]);
  });

  it('with instagram_padding a tall photo may list Instagram (padded variant, #5196)', () => {
    const q = { ...queue(), instagram_ok_photo_ids: [2], instagram_padding: true };
    q.posts = [post({ id: 'tall', photo_id: 1, platforms: ['x', 'instagram'] })];
    expect(validateQueue(q)).toEqual([]);
  });

  it('the real queue rotates the five cleared photos and pads every Instagram photo (#5196)', () => {
    expect(validateQueue(real)).toEqual([]);
    expect(real.photo_reuse_min_gap_days).toBeGreaterThanOrEqual(4);
    expect(real.instagram_padding).toBe(true);
    const upcoming = real.posts.filter((p) => p.publish_at >= '2026-11-15');
    expect(upcoming.every((p) => p.platforms.includes('instagram'))).toBe(true);
  });

  it('classifies due, late and upcoming posts and skips posted ones', () => {
    const q = queue();
    q.posts = [
      post({ id: 'due', publish_at: '2026-11-09T10:00:00-05:00', photo_id: 1 }),
      post({ id: 'late', publish_at: '2026-11-08T10:00:00-05:00', photo_id: 2 }),
      post({ id: 'next', publish_at: '2026-11-10T10:00:00-05:00', photo_id: 2 }),
      post({ id: 'done', publish_at: '2026-11-09T10:00:00-05:00', photo_id: 1 }),
    ];
    const now = Date.parse('2026-11-09T11:00:00-05:00');
    const r = classifyPosts(q, now, ['done']);
    expect(r.due.map((p) => p.id)).toEqual(['due']);
    expect(r.late.map((p) => p.id)).toEqual(['late']);
    expect(r.upcoming.map((p) => p.id)).toEqual(['next']);
  });

  it('treats the lateness window as inclusive at 4 hours and late after', () => {
    const q = queue();
    q.posts = [post()];
    expect(classifyPosts(q, Date.parse('2026-11-09T14:00:00-05:00')).due).toHaveLength(1);
    expect(classifyPosts(q, Date.parse('2026-11-09T14:00:01-05:00')).late).toHaveLength(1);
  });
});

describe('queue platform rules for Instagram', () => {
  it('keeps Instagram off the posts whose photo is outside its aspect ratio', () => {
    const queue = JSON.parse(readFileSync('data/social-post-queue.json', 'utf8'));
    const byPhoto = (id) => queue.posts.find((p) => p.photo_id === id);
    expect(byPhoto(859).platforms).toContain('instagram');
    expect(byPhoto(860).platforms).not.toContain('instagram');
    expect(byPhoto(864).platforms).not.toContain('instagram');
  });
});

describe('interim Eig website-only social guard (#5865)', () => {
  it('rejects a post that names Jonathan Eig', () => {
    const msg = validatePost(post({ sources: 'Interview with Jonathan Eig' }), queue()).join();
    expect(msg).toMatch(/Jonathan Eig/);
    expect(msg).toMatch(/website only/);
  });

  it('rejects a post that names the Eig book title outside farewell-speech phrasing', () => {
    const msg = validatePost(
      post({ topic: 'Quotes from Luckiest Man', text: `A quote from the biography.\n\n${footer}` }),
      queue(),
    ).join();
    expect(msg).toMatch(/Luckiest Man/);
    expect(msg).toMatch(/website only/);
  });

  it('still accepts Gehrig farewell-speech posts that say luckiest man on earth', () => {
    expect(
      validatePost(
        post({
          topic: 'Luckiest man on earth',
          text: `Gehrig told the crowd he considered himself the luckiest man on the face of the earth.\n\n${footer}`,
        }),
        queue(),
      ),
    ).toEqual([]);
  });

  it('accepts the committed queue and 2027 schedule draft under the guard', () => {
    expect(real.social_excluded_source_terms).toEqual(['Luckiest Man', 'Jonathan Eig']);
    expect(validateQueue(real)).toEqual([]);
    expect(validateScheduleDraft(scheduleDraft, real)).toEqual([]);
  });

  it('rejects a schedule row whose platform is outside channel_eligibility', () => {
    const draft = { rows: [scheduleRow({ platform: 'instagram', channel_eligibility: ['website', 'facebook'] })] };
    expect(validateScheduleDraft(draft, queue()).join()).toMatch(/outside channel_eligibility/);
  });

  it('rejects a schedule row sourced from an excluded term', () => {
    const draft = {
      rows: [scheduleRow({ content_source_id: 'd1:story:eig-luckiest-man-excerpt', content_title: 'From Luckiest Man' })],
    };
    expect(validateScheduleDraft(draft, queue()).join()).toMatch(/website only/);
  });
});
