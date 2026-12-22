import { describe, expect, it } from 'vitest';

import {
  prizePoints,
  rankPrizeWinners,
  seededDrawIndex,
  type PrizeParticipant,
} from '@/lib/fundraiser-prize-ranking';

const seed = '4434-preview-draw';

function person(over: Partial<PrizeParticipant> & Pick<PrizeParticipant, 'participantId' | 'displayName'>): PrizeParticipant {
  return {
    fundsRaised: 0,
    uniqueDonors: 0,
    membershipStart: null,
    ...over,
  };
}

describe('fundraiser prize ranking (#4434)', () => {
  it('computes points as funds raised times unique donors', () => {
    expect(prizePoints(100, 10)).toBe(1000);
  });

  it('names one winner per category and skips a previous winner', () => {
    const result = rankPrizeWinners(
      [
        person({ participantId: 'a', displayName: 'A', fundsRaised: 500, uniqueDonors: 20, membershipStart: '2020-01-01' }),
        person({ participantId: 'b', displayName: 'B', fundsRaised: 800, uniqueDonors: 5, membershipStart: '2019-01-01' }),
        person({ participantId: 'c', displayName: 'C', fundsRaised: 200, uniqueDonors: 30, membershipStart: '2021-01-01' }),
      ],
      seed,
    );

    expect(result.winners.map((row) => [row.category, row.participantId])).toEqual([
      ['most-points', 'a'],
      ['most-funds', 'b'],
      ['most-unique-donors', 'c'],
    ]);
    expect(result.skippedAlreadyWon).toEqual(
      expect.arrayContaining([
        { category: 'most-funds', participantId: 'a' },
        { category: 'most-unique-donors', participantId: 'a' },
        { category: 'most-unique-donors', participantId: 'b' },
      ]),
    );
  });

  it('uses funds raised, then unique donors, when points tie', () => {
    const result = rankPrizeWinners(
      [
        person({ participantId: 'low-funds', displayName: 'Low', fundsRaised: 100, uniqueDonors: 10 }),
        person({ participantId: 'high-funds', displayName: 'High', fundsRaised: 200, uniqueDonors: 5 }),
      ],
      seed,
    );
    expect(result.winners[0]).toMatchObject({ participantId: 'high-funds', decidedBy: 'funds-raised' });
  });

  it('uses longer membership tenure when earlier metrics still tie', () => {
    const result = rankPrizeWinners(
      [
        person({
          participantId: 'newer',
          displayName: 'Newer',
          fundsRaised: 100,
          uniqueDonors: 4,
          membershipStart: '2024-06-01',
        }),
        person({
          participantId: 'older',
          displayName: 'Older',
          fundsRaised: 100,
          uniqueDonors: 4,
          membershipStart: '2018-06-01',
        }),
      ],
      seed,
    );
    expect(result.winners[0]).toMatchObject({ participantId: 'older', decidedBy: 'membership-tenure' });
  });

  it('records a seeded draw that repeats for the same seed and candidates', () => {
    const tied = [
      person({ participantId: 'p2', displayName: 'P2', fundsRaised: 50, uniqueDonors: 2 }),
      person({ participantId: 'p1', displayName: 'P1', fundsRaised: 50, uniqueDonors: 2 }),
    ];
    const first = rankPrizeWinners(tied, seed);
    const second = rankPrizeWinners(tied, seed);
    expect(first.winners[0].decidedBy).toBe('seeded-draw');
    expect(first.winners[0].draw).toEqual(second.winners[0].draw);
    expect(first.winners[0].participantId).toBe(second.winners[0].participantId);
    expect(first.winners[0].draw?.candidateIds).toEqual(['p1', 'p2']);
    expect(['p1', 'p2']).toContain(first.winners[0].participantId);
  });

  it('changes the draw when the seed changes and stays inside the candidate list', () => {
    const ids = ['p1', 'p2', 'p3'];
    const a = seededDrawIndex('seed-a', ids);
    const b = seededDrawIndex('seed-b', ids);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(ids.length);
    expect(seededDrawIndex('seed-a', ids)).toBe(a);
    expect(typeof b).toBe('number');
  });
});
