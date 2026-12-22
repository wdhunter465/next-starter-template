import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isAnnouncementDate, technicalInfoHit, validatePost, validateQueueShape, websiteInfoHit } from '../scripts/ops/social-post-queue.mjs';

const real = JSON.parse(readFileSync('data/social-post-queue.json', 'utf8'));
const footer = real.footer_required;
const base = {
  id: 'p', publish_at: '2026-12-22T10:00:00-05:00', topic: 'Career runs scored',
  text: `Gehrig scored 1,888 runs.\n\n${footer}`, alt_text: 'A photo', photo_id: real.rights_cleared_photo_ids[0],
  platforms: ['x'], sources: 'Baseball-Reference', status: 'approved',
};

describe('Gehrig-related social text (#6182, amended #6259)', () => {
  it('accepts a Gehrig fact', () => {
    expect(validatePost(base, real).filter((m) => /website information/.test(m))).toEqual([]);
  });
  it('rejects a Website topic', () => {
    expect(validatePost({ ...base, topic: 'Website: About page' }, real).join()).toMatch(/website information/);
  });
  it('rejects sign-in and accessibility wording', () => {
    expect(websiteInfoHit({ topic: 'x', text: 'Members sign in on our site.' })).not.toBeNull();
    expect(websiteInfoHit({ topic: 'x', text: 'We build toward WCAG 2.x Level AA.' })).not.toBeNull();
  });
  it('does not apply to skipped posts or to posts before 2026-12-19', () => {
    expect(validatePost({ ...base, topic: 'Website: About page', status: 'skipped' }, real).join()).not.toMatch(/website information/);
    expect(validatePost({ ...base, publish_at: '2026-12-05T10:00:00-05:00', topic: 'Website: Contact page' }, real).join()).not.toMatch(/website information/);
  });
  it('leaves no approved post from 2026-12-19 giving website information', () => {
    const bad = real.posts.filter((p) => p.status === 'approved' && Date.parse(p.publish_at) >= Date.parse('2026-12-19T00:00:00-05:00') && websiteInfoHit(p));
    expect(bad.map((p) => p.id)).toEqual([]);
  });
});

import { footerRuleFor, hasUrl, validateQueueShape } from '../scripts/ops/social-post-queue.mjs';

describe('text-only footer from 2026-12-23 (#6182, moved up from 2027-04-01 by Product Authority, 2026-12-22, #6294)', () => {
  const textFooter = real.footer_text_only;
  const later = { ...base, publish_at: '2027-04-08T10:00:00-04:00' };

  it('keeps the URL footer for posts published before the cutoff', () => {
    expect(footerRuleFor(real, '2026-12-22T10:00:00-05:00')).toEqual({ footer: real.footer_required, textOnly: false });
    expect(validatePost(base, real).join()).not.toMatch(/footer/);
    expect(real.footer_text_only_from.slice(0, 10)).toBe('2026-12-23');
    const staged = real.posts.filter((p) => p.publish_at.slice(0, 10) >= '2026-12-23');
    expect(staged.some((p) => /https?:\/\//.test(p.text))).toBe(false);
  });
  it('requires the text-only footer from the cutoff', () => {
    expect(footerRuleFor(real, later.publish_at)).toEqual({ footer: textFooter, textOnly: true });
    expect(validatePost({ ...later, text: `Gehrig scored 1,888 runs.\n\n${textFooter}` }, real).join()).not.toMatch(/footer|URL/);
    expect(validatePost({ ...later, text: `Gehrig scored 1,888 runs.\n\n${footer}` }, real).join()).toMatch(/text-only footer/);
  });
  it('rejects a URL in a text-only post', () => {
    expect(validatePost({ ...later, text: `See https://example.com. ${textFooter}` }, real).join()).toMatch(/contains a URL/);
    expect(hasUrl('Find us at lougehrigfanclub.com.')).toBe(false);
    expect(hasUrl('Go to www.example.com')).toBe(true);
  });
  it('accepts the real queue, and the 3-31 gap holds an approved Gehrig post (#6261)', () => {
    expect(validateQueueShape(real)).toEqual([]);
    const post = real.posts.find((p) => p.id === '2027-03-31-daily');
    expect(post.status).toBe('approved');
    expect(validatePost(post, real)).toEqual([]);
  });
  it('rejects a text-only footer that holds a URL', () => {
    expect(validateQueueShape({ ...real, footer_text_only: 'Visit https://x.com' }).join()).toMatch(/must not contain a URL/);
  });
});

describe('text-only footer before the cutoff (#6182)', () => {
  it('accepts either footer on a post before footer_text_only_from, and rejects a URL on the text-only one', async () => {
    const { validatePost } = await import('../scripts/ops/social-post-queue.mjs');
    const queue = JSON.parse((await import('node:fs')).readFileSync('data/social-post-queue.json', 'utf8'));
    const base = queue.posts.find((p) => p.id === '2026-12-22-daily');
    const textOnly = { ...base, text: `Gehrig played 2,130 straight games.\n\n${queue.footer_text_only}` };
    expect(validatePost(textOnly, queue)).toEqual([]);
    const withUrl = { ...base, text: `See https://example.com\n\n${queue.footer_text_only}` };
    expect(validatePost(withUrl, queue).join(' ')).toMatch(/URL/);
  });
});

describe('LGFC announcements on planned dates (#6259)', () => {
  const announce = real.announcement_dates[0];
  const feature = { ...base, topic: 'Members area opens', text: `Members sign in on our site. Joining is free.\n\n${footer}` };

  it('records planned announcement dates in the queue', () => {
    expect(real.announcement_dates).toEqual(expect.arrayContaining(['2027-02-01']));
    expect(validateQueueShape({ ...real, announcement_dates: ['soon'] }).join()).toMatch(/announcement_dates/);
  });
  it('rejects feature wording on an ordinary day and accepts it on an announcement date', () => {
    expect(validatePost(feature, real).join()).toMatch(/website information/);
    const on = { ...feature, publish_at: `${announce}T10:00:00-05:00` };
    expect(isAnnouncementDate(real, on)).toBe(true);
    expect(validatePost(on, real).join()).not.toMatch(/website information/);
  });
  it('rejects technical information on every date, announcement dates included', () => {
    for (const text of [
      'We host the site on Cloudflare and store records in a database.',
      'Our API endpoint takes a token for sign-in.',
      'The admin panel runs on Next.js.',
    ]) {
      expect(technicalInfoHit({ topic: 'x', text })).not.toBeNull();
      const on = { ...base, publish_at: `${announce}T10:00:00-05:00`, text: `${text}\n\n${footer}` };
      expect(validatePost(on, real).join()).toMatch(/technical information/);
    }
  });
  it('leaves no approved post in the real queue with technical information', () => {
    const bad = real.posts.filter((p) => p.status === 'approved' && technicalInfoHit(p));
    expect(bad.map((p) => p.id)).toEqual([]);
  });
});
