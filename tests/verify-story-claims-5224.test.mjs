import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkClaim, matchTrusted, renderReport, requiredSourcesFor, verifyBatch } from '../scripts/content-pipeline/verify-story-claims.mjs';

const trusted = JSON.parse(readFileSync('data/stories/trusted-sources.json', 'utf8'));

const eig = (supports = 'agree', extra = {}) => ({ name: 'Luckiest Man', author: 'Jonathan Eig', page: '123', supports, ...extra });
const hof = (supports = 'agree', extra = {}) => ({ name: 'HOF', url: 'https://baseballhall.org/x', supports, ...extra });
const mlb = (supports = 'agree', extra = {}) => ({ name: 'MLB', url: 'https://www.mlb.com/y', supports, ...extra });
const bref = (supports = 'agree', extra = {}) => ({ name: 'BR', url: 'https://www.baseball-reference.com/z', supports, ...extra });

describe('trusted source matching (#5224)', () => {
  it('records Eig as a trusted book and the preferred tie-breaker', () => {
    const entry = trusted.sources.find((s) => s.id === 'eig-luckiest-man');
    expect(entry).toMatchObject({ type: 'book', author: 'Jonathan Eig', preferred_tiebreaker: true });
  });

  it('matches a book by title and author, and a web source by domain or subdomain', () => {
    expect(matchTrusted(eig(), trusted)?.id).toBe('eig-luckiest-man');
    expect(matchTrusted({ name: 'Luckiest Man', author: 'Someone Else' }, trusted)).toBeNull();
    expect(matchTrusted({ name: 'x', url: 'https://www.mlb.com/a' }, trusted)?.id).toBe('mlb');
    expect(matchTrusted({ name: 'x', url: 'https://chroniclingamerica.loc.gov/a' }, trusted)?.id).toBe('library-of-congress');
    expect(matchTrusted({ name: 'x', url: 'https://notmlb.com/a' }, trusted)).toBeNull();
    expect(matchTrusted({ name: 'x', url: 'https://mlb.com.evil.example/a' }, trusted)).toBeNull();
    expect(matchTrusted(null, trusted)).toBeNull();
  });
});

describe('claim check (#5224)', () => {
  it('verifies a claim with three distinct agreeing trusted sources', () => {
    expect(checkClaim({ claim: 'c', sources: [eig(), hof(), mlb()] }, trusted).status).toBe('verified');
  });

  it('cannot mark a non-Eig claim ready with fewer than three sources', () => {
    const two = checkClaim({ claim: 'c', sources: [hof(), mlb()] }, trusted);
    expect(two.status).toBe('insufficient');
    expect(two.reasons.join(' ')).toMatch(/2 of 3/);
    expect(checkClaim({ claim: 'c', sources: [] }, trusted).status).toBe('insufficient');
  });

  it('counts a source once however many of its pages are cited', () => {
    const sameSite = checkClaim({ claim: 'c', sources: [mlb(), { name: 'MLB 2', url: 'https://www.mlb.com/other', supports: 'agree' }, hof()] }, trusted);
    expect(sameSite.status).toBe('insufficient');
    expect(sameSite.agreeing.sort()).toEqual(['hall-of-fame', 'mlb']);
  });

  it('does not count sources that are not on the trusted list, and says so', () => {
    const r = checkClaim({ claim: 'c', sources: [hof(), mlb(), { name: 'Random blog', url: 'https://example.com/b', supports: 'agree' }] }, trusted);
    expect(r.status).toBe('insufficient');
    expect(r.untrusted).toEqual(['Random blog']);
    expect(r.reasons.join(' ')).toContain('not on the trusted list');
  });

  it('flags a conflict with the sources that disagree', () => {
    const r = checkClaim({ claim: 'c', sources: [hof(), mlb(), bref('disagree', { says: 'June 3' })] }, trusted);
    expect(r.status).toBe('conflict');
    expect(r.disagreeing).toEqual([{ id: 'baseball-reference', says: 'June 3' }]);
    expect(r.reasons.join(' ')).toContain('baseball-reference');
  });

  it('verifies a claim on Eig alone, immediately (Product Authority, 2026-11-14)', () => {
    const r = checkClaim({ claim: 'c', sources: [eig()] }, trusted);
    expect(r.status).toBe('verified');
    expect(r.reasons.join(' ')).toMatch(/Eig's Luckiest Man/);
  });

  it('keeps Eig as the winner when another trusted source disagrees, and records the dissent', () => {
    const r = checkClaim({ claim: 'c', sources: [eig(), bref('disagree', { says: 'x' })] }, trusted);
    expect(r.status).toBe('verified');
    expect(r.reasons.join(' ')).toMatch(/dissent recorded from baseball-reference/);
    expect(r.disagreeing).toEqual([{ id: 'baseball-reference', says: 'x' }]);
  });

  it('does not use the Eig rule when Eig disagrees or is not among the agreeing sources', () => {
    expect(checkClaim({ claim: 'c', sources: [eig('disagree'), hof(), mlb(), bref()] }, trusted).status).toBe('conflict');
    expect(checkClaim({ claim: 'c', sources: [hof(), mlb(), bref(), { name: 'SABR', url: 'https://sabr.org/a', supports: 'disagree' }] }, trusted).status).toBe('conflict');
  });

  it('treats a source with no agree or disagree as invalid, and a claim with no text as invalid', () => {
    expect(checkClaim({ claim: 'c', sources: [eig(), hof(), mlb(), { name: 'x', url: 'https://sabr.org/q' }] }, trusted).status).toBe('invalid');
    expect(checkClaim({ claim: '', sources: [eig(), hof(), mlb()] }, trusted).status).toBe('invalid');
  });
});

describe('batch check (#5224)', () => {
  const batch = {
    stories: [
      { tag: 'good-story', claims: [{ claim: 'a', sources: [eig(), hof(), mlb()] }, { claim: 'b', sources: [eig(), hof(), bref()] }] },
      { tag: 'one-weak-claim', claims: [{ claim: 'a', sources: [eig(), hof(), mlb()] }, { claim: 'b', sources: [hof()] }] },
      { tag: 'no-claims' },
    ],
  };

  it('marks a story ready only when every claim is verified', () => {
    const result = verifyBatch(batch, trusted);
    expect(result.stories.map((s) => [s.tag, s.status])).toEqual([
      ['good-story', 'verified_ready'],
      ['one-weak-claim', 'needs_work'],
      ['no-claims', 'needs_work'],
    ]);
    expect(result.readyCount).toBe(1);
    expect(result.needsWorkCount).toBe(2);
    expect(result.stories[2].flags.join(' ')).toMatch(/no claims recorded/);
  });

  it('reports each flagged claim and the counts', () => {
    const text = renderReport(verifyBatch(batch, trusted));
    expect(text).toContain('1 verified-ready, 2 need work');
    expect(text).toContain('WORK   one-weak-claim (1/2 claims verified)');
    expect(text).toContain('insufficient: b');
  });

  it('passes the example: one story ready, one flagged with the dissenting source', () => {
    const example = JSON.parse(readFileSync('data/stories/example-verification.json', 'utf8'));
    const result = verifyBatch(example, trusted);
    expect(result.stories[0].status).toBe('verified_ready');
    expect(result.stories[1].status).toBe('needs_work');
    expect(result.stories[1].flags.join(' ')).toMatch(/conflict/);
  });
});

describe('two sources for an ordinary fact (#5580)', () => {
  it('verifies a fact claim on two distinct agreeing trusted sources', () => {
    const r = checkClaim({ claim: 'Born 1903', kind: 'fact', sources: [hof(), bref()] }, trusted);
    expect(r.status).toBe('verified');
    expect(requiredSourcesFor({ kind: 'fact' })).toBe(2);
  });

  it('leaves a fact claim with one source insufficient, and says 1 of 2', () => {
    const r = checkClaim({ claim: 'c', kind: 'fact', sources: [hof()] }, trusted);
    expect(r.status).toBe('insufficient');
    expect(r.reasons.join(' ')).toMatch(/1 of 2/);
  });

  it('still needs three for an unmarked, contested or quotation claim', () => {
    for (const kind of [undefined, 'contested', 'quotation', 'Fact ', 'ordinary']) {
      const r = checkClaim({ claim: 'c', kind, sources: [hof(), bref()] }, trusted);
      expect(r.status).toBe('insufficient');
      expect(requiredSourcesFor({ kind })).toBe(3);
    }
    expect(checkClaim({ claim: 'c', kind: 'quotation', sources: [hof(), bref(), mlb()] }, trusted).status).toBe('verified');
  });

  it('counts two pages of one source once, and Chronicling America with the Library of Congress as one', () => {
    const loc = { name: 'LoC', url: 'https://www.loc.gov/item/x', supports: 'agree' };
    const ca = { name: 'CA', url: 'https://chroniclingamerica.loc.gov/y', supports: 'agree' };
    expect(checkClaim({ claim: 'c', kind: 'fact', sources: [hof(), hof('agree', { url: 'https://baseballhall.org/other' })] }, trusted).status).toBe('insufficient');
    expect(checkClaim({ claim: 'c', kind: 'fact', sources: [loc, ca] }, trusted).status).toBe('insufficient');
  });

  it('keeps a disagreement a conflict even for a fact claim', () => {
    expect(checkClaim({ claim: 'c', kind: 'fact', sources: [hof(), bref(), mlb('disagree', { says: 'other' })] }, trusted).status).toBe('conflict');
  });
});
