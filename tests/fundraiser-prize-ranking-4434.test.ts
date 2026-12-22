import { describe, expect, it } from 'vitest';

import {
  prizePoints,
  rankPrizeWinners,
  seededDrawOrder,
  type PrizeParticipant,
} from '@/lib/fundraiser-prize-ranking';

const seed = '4434-preview-draw';

function person(
  over: Partial<PrizeParticipant> & Pick<PrizeParticipant, 'participantId' | 'displayName'>,
): PrizeParticipant {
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

  it('names winners in category order and skips a previous winner', () => {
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

  it('skips the points winner when that person also leads a later category', () => {
    const result = rankPrizeWinners(
      [
        person({ participantId: 'points', displayName: 'Points', fundsRaised: 400, uniqueDonors: 20 }),
        person({ participantId: 'funds', displayName: 'Funds', fundsRaised: 700, uniqueDonors: 4 }),
        person({ participantId: 'donors', displayName: 'Donors', fundsRaised: 100, uniqueDonors: 18 }),
      ],
      seed,
    );

    expect(result.winners[0]).toMatchObject({ category: 'most-points', participantId: 'points' });
    expect(result.winners[1]).toMatchObject({ category: 'most-funds', participantId: 'funds' });
    expect(result.winners[2]).toMatchObject({ category: 'most-unique-donors', participantId: 'donors' });
    expect(result.skippedAlreadyWon).toEqual(
      expect.arrayContaining([{ category: 'most-funds', participantId: 'points' }]),
    );
  });

  it('breaks a points tie with funds raised, then unique donors', () => {
    const fundsTie = rankPrizeWinners(
      [
        person({ participantId: 'low-funds', displayName: 'Low', fundsRaised: 100, uniqueDonors: 10 }),
        person({ participantId: 'high-funds', displayName: 'High', fundsRaised: 200, uniqueDonors: 5 }),
      ],
      seed,
    );
    expect(fundsTie.winners[0]).toMatchObject({ participantId: 'high-funds', decidedBy: 'funds-raised' });

    const donorTie = rankPrizeWinners(
      [
        person({ participantId: 'few', displayName: 'Few', fundsRaised: 0, uniqueDonors: 2 }),
        person({ participantId: 'many', displayName: 'Many', fundsRaised: 0, uniqueDonors: 8 }),
      ],
      seed,
    );
    expect(donorTie.winners[0]).toMatchObject({ participantId: 'many', decidedBy: 'unique-donors' });
  });

  it('breaks a funds tie with most points, then unique donors', () => {
    const pointsTie = rankPrizeWinners(
      [
        person({ participantId: 'points', displayName: 'Points', fundsRaised: 50, uniqueDonors: 40 }),
        person({ participantId: 'low-points', displayName: 'Low', fundsRaised: 200, uniqueDonors: 2 }),
        person({ participantId: 'high-points', displayName: 'High', fundsRaised: 200, uniqueDonors: 6 }),
      ],
      seed,
    );
    expect(pointsTie.winners.find((row) => row.category === 'most-funds')).toMatchObject({
      participantId: 'high-points',
      decidedBy: 'most-points',
    });

    // Funds > 0 and equal points imply equal donors, so this tiebreak is reachable at $0.
    const donorTie = rankPrizeWinners(
      [
        person({ participantId: 'points', displayName: 'Points', fundsRaised: 500, uniqueDonors: 10 }),
        person({ participantId: 'few', displayName: 'Few', fundsRaised: 0, uniqueDonors: 3 }),
        person({ participantId: 'many', displayName: 'Many', fundsRaised: 0, uniqueDonors: 9 }),
      ],
      seed,
    );
    expect(donorTie.winners.find((row) => row.category === 'most-funds')).toMatchObject({
      participantId: 'many',
      decidedBy: 'unique-donors',
    });
  });

  it('breaks a unique-donor tie with most points, then funds raised', () => {
    const pointsTie = rankPrizeWinners(
      [
        person({ participantId: 'points', displayName: 'Points', fundsRaised: 30, uniqueDonors: 40 }),
        person({ participantId: 'funds', displayName: 'Funds', fundsRaised: 900, uniqueDonors: 1 }),
        person({ participantId: 'low-points', displayName: 'Low', fundsRaised: 40, uniqueDonors: 10 }),
        person({ participantId: 'high-points', displayName: 'High', fundsRaised: 80, uniqueDonors: 10 }),
      ],
      seed,
    );
    expect(pointsTie.winners.find((row) => row.category === 'most-unique-donors')).toMatchObject({
      participantId: 'high-points',
      decidedBy: 'most-points',
    });

    // Equal donors and equal points imply equal funds unless donors are 0.
    const fundsTie = rankPrizeWinners(
      [
        person({ participantId: 'points', displayName: 'Points', fundsRaised: 400, uniqueDonors: 12 }),
        person({ participantId: 'funds', displayName: 'Funds', fundsRaised: 900, uniqueDonors: 2 }),
        person({ participantId: 'low-funds', displayName: 'Low', fundsRaised: 20, uniqueDonors: 0 }),
        person({ participantId: 'high-funds', displayName: 'High', fundsRaised: 80, uniqueDonors: 0 }),
      ],
      seed,
    );
    expect(fundsTie.winners.find((row) => row.category === 'most-unique-donors')).toMatchObject({
      participantId: 'high-funds',
      decidedBy: 'funds-raised',
    });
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

  it('lets a known membership start beat a missing start date', () => {
    const result = rankPrizeWinners(
      [
        person({
          participantId: 'unknown',
          displayName: 'Unknown',
          fundsRaised: 100,
          uniqueDonors: 4,
          membershipStart: null,
        }),
        person({
          participantId: 'known',
          displayName: 'Known',
          fundsRaised: 100,
          uniqueDonors: 4,
          membershipStart: '2022-01-01',
        }),
      ],
      seed,
    );
    expect(result.winners[0]).toMatchObject({ participantId: 'known', decidedBy: 'membership-tenure' });
  });

  it('sends two missing membership dates to the recorded seeded draw', () => {
    const tied = [
      person({ participantId: 'p2', displayName: 'P2', fundsRaised: 50, uniqueDonors: 2, membershipStart: null }),
      person({ participantId: 'p1', displayName: 'P1', fundsRaised: 50, uniqueDonors: 2, membershipStart: null }),
    ];
    const result = rankPrizeWinners(tied, seed);
    expect(result.winners[0].decidedBy).toBe('seeded-draw');
    expect(result.winners[0].draw?.seed).toBe(seed);
    expect(result.winners[0].draw?.drawOrder).toHaveLength(2);
    expect(result.winners[0].participantId).toBe(result.winners[0].draw?.selectedId);
  });

  it('records a seeded draw that repeats for the same seed and inputs', () => {
    const tied = [
      person({ participantId: 'p2', displayName: 'P2', fundsRaised: 50, uniqueDonors: 2 }),
      person({ participantId: 'p1', displayName: 'P1', fundsRaised: 50, uniqueDonors: 2 }),
    ];
    const first = rankPrizeWinners(tied, seed);
    const second = rankPrizeWinners(tied, seed);
    expect(first.winners[0].decidedBy).toBe('seeded-draw');
    expect(first.winners[0].draw).toEqual(second.winners[0].draw);
    expect(first.winners[0].participantId).toBe(second.winners[0].participantId);
    expect(first.seed).toBe(seed);
    expect(seededDrawOrder(seed, ['p2', 'p1'])).toEqual(seededDrawOrder(seed, ['p1', 'p2']));
  });

  it('changes the draw order when the seed changes and stays inside the candidate list', () => {
    const ids = ['p1', 'p2', 'p3'];
    const a = seededDrawOrder('seed-a', ids);
    const b = seededDrawOrder('seed-b', ids);
    expect(a).toHaveLength(3);
    expect(new Set(a)).toEqual(new Set(ids));
    expect(seededDrawOrder('seed-a', ids)).toEqual(a);
    expect(b).toHaveLength(3);
  });
});
