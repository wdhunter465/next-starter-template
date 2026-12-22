/**
 * 2027 fundraiser prize ranking (#4434).
 * Pure function: no prize names, no Givebutter calls, no Production writes.
 *
 * Points = funds raised × unique donors.
 * Winners are named in order: Most Points Earned, Most Funds Raised, Most Unique Donors.
 * One prize per participant. Higher is better. Longer membership tenure wins that tiebreak.
 * A remaining tie uses a recorded seeded draw so the same inputs and seed always repeat.
 */

export const PRIZE_CATEGORY_ORDER = [
  'most-points',
  'most-funds',
  'most-unique-donors',
] as const;

export type PrizeCategoryId = (typeof PRIZE_CATEGORY_ORDER)[number];

export type PrizeParticipant = {
  participantId: string;
  displayName: string;
  fundsRaised: number;
  uniqueDonors: number;
  /** ISO calendar date YYYY-MM-DD, or null when tenure is unknown. */
  membershipStart: string | null;
};

export type PrizeStanding = PrizeParticipant & {
  points: number;
};

export type PrizeTieBreak =
  | 'category-metric'
  | 'funds-raised'
  | 'unique-donors'
  | 'most-points'
  | 'membership-tenure'
  | 'seeded-draw';

export type PrizeWinner = {
  category: PrizeCategoryId;
  categoryLabel: string;
  participantId: string;
  displayName: string;
  fundsRaised: number;
  uniqueDonors: number;
  points: number;
  membershipStart: string | null;
  decidedBy: PrizeTieBreak;
  draw: {
    seed: string;
    candidateIds: string[];
    selectedId: string;
  } | null;
};

export type PrizeRankingResult = {
  seed: string;
  winners: PrizeWinner[];
  skippedAlreadyWon: Array<{ category: PrizeCategoryId; participantId: string }>;
};

const CATEGORY_LABEL: Record<PrizeCategoryId, string> = {
  'most-points': 'Most Points Earned',
  'most-funds': 'Most Funds Raised',
  'most-unique-donors': 'Most Unique Donors',
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function prizePoints(fundsRaised: number, uniqueDonors: number): number {
  return fundsRaised * uniqueDonors;
}

function compareNumberDesc(a: number, b: number): number {
  return b - a;
}

/** Earlier start date means longer tenure. Unknown dates sort after known dates. */
function compareTenure(a: string | null, b: string | null): number {
  if (a && b) return a.localeCompare(b);
  if (a && !b) return -1;
  if (!a && b) return 1;
  return 0;
}

/** djb2-style hash so the draw is recorded and repeatable, not Math.random. */
export function seededDrawIndex(seed: string, candidateIds: string[]): number {
  const material = `${seed}|${candidateIds.join(',')}`;
  let hash = 5381;
  for (let i = 0; i < material.length; i += 1) {
    hash = ((hash << 5) + hash + material.charCodeAt(i)) >>> 0;
  }
  return candidateIds.length === 0 ? 0 : hash % candidateIds.length;
}

function metricFor(category: PrizeCategoryId, row: PrizeStanding): number {
  if (category === 'most-points') return row.points;
  if (category === 'most-funds') return row.fundsRaised;
  return row.uniqueDonors;
}

function compareForCategory(category: PrizeCategoryId, a: PrizeStanding, b: PrizeStanding): {
  order: number;
  decidedBy: PrizeTieBreak | null;
} {
  const primary = compareNumberDesc(metricFor(category, a), metricFor(category, b));
  if (primary !== 0) return { order: primary, decidedBy: 'category-metric' };

  if (category === 'most-points') {
    const funds = compareNumberDesc(a.fundsRaised, b.fundsRaised);
    if (funds !== 0) return { order: funds, decidedBy: 'funds-raised' };
    const donors = compareNumberDesc(a.uniqueDonors, b.uniqueDonors);
    if (donors !== 0) return { order: donors, decidedBy: 'unique-donors' };
  } else if (category === 'most-funds') {
    const points = compareNumberDesc(a.points, b.points);
    if (points !== 0) return { order: points, decidedBy: 'most-points' };
    const donors = compareNumberDesc(a.uniqueDonors, b.uniqueDonors);
    if (donors !== 0) return { order: donors, decidedBy: 'unique-donors' };
  } else {
    const points = compareNumberDesc(a.points, b.points);
    if (points !== 0) return { order: points, decidedBy: 'most-points' };
    const funds = compareNumberDesc(a.fundsRaised, b.fundsRaised);
    if (funds !== 0) return { order: funds, decidedBy: 'funds-raised' };
  }

  const tenure = compareTenure(a.membershipStart, b.membershipStart);
  if (tenure !== 0) return { order: tenure, decidedBy: 'membership-tenure' };

  return { order: 0, decidedBy: null };
}

function normalizeParticipant(row: PrizeParticipant, index: number): PrizeStanding {
  if (!row.participantId.trim()) {
    throw new Error(`participant[${index}].participantId must be a non-empty string.`);
  }
  if (!row.displayName.trim()) {
    throw new Error(`participant[${index}].displayName must be a non-empty string.`);
  }
  if (!Number.isFinite(row.fundsRaised) || row.fundsRaised < 0) {
    throw new Error(`participant[${index}].fundsRaised must be a non-negative number.`);
  }
  if (!Number.isInteger(row.uniqueDonors) || row.uniqueDonors < 0) {
    throw new Error(`participant[${index}].uniqueDonors must be a non-negative integer.`);
  }
  if (row.membershipStart !== null && !ISO_DATE.test(row.membershipStart)) {
    throw new Error(`participant[${index}].membershipStart must be YYYY-MM-DD or null.`);
  }
  return {
    participantId: row.participantId.trim(),
    displayName: row.displayName.trim(),
    fundsRaised: row.fundsRaised,
    uniqueDonors: row.uniqueDonors,
    membershipStart: row.membershipStart,
    points: prizePoints(row.fundsRaised, row.uniqueDonors),
  };
}

export function rankPrizeWinners(participants: PrizeParticipant[], seed: string): PrizeRankingResult {
  if (!seed.trim()) {
    throw new Error('seed must be a non-empty string.');
  }

  const standings = participants.map(normalizeParticipant);
  const won = new Set<string>();
  const winners: PrizeWinner[] = [];
  const skippedAlreadyWon: PrizeRankingResult['skippedAlreadyWon'] = [];

  for (const category of PRIZE_CATEGORY_ORDER) {
    const eligible = standings.filter((row) => {
      if (won.has(row.participantId)) {
        skippedAlreadyWon.push({ category, participantId: row.participantId });
        return false;
      }
      return true;
    });

    if (eligible.length === 0) continue;

    const ranked = [...eligible].sort((a, b) => {
      const cmp = compareForCategory(category, a, b);
      if (cmp.order !== 0) return cmp.order;
      return a.participantId.localeCompare(b.participantId);
    });

    const leader = ranked[0];
    const tied = ranked.filter((row) => compareForCategory(category, leader, row).order === 0);
    let selected = leader;
    let decidedBy: PrizeTieBreak = 'category-metric';
    let draw: PrizeWinner['draw'] = null;

    if (tied.length === 1) {
      const runnerUp = ranked[1];
      decidedBy = runnerUp ? compareForCategory(category, leader, runnerUp).decidedBy ?? 'category-metric' : 'category-metric';
    } else {
      const candidateIds = tied.map((row) => row.participantId).sort((a, b) => a.localeCompare(b));
      const selectedId = candidateIds[seededDrawIndex(seed, candidateIds)];
      selected = tied.find((row) => row.participantId === selectedId) ?? tied[0];
      decidedBy = 'seeded-draw';
      draw = { seed, candidateIds, selectedId: selected.participantId };
    }

    won.add(selected.participantId);
    winners.push({
      category,
      categoryLabel: CATEGORY_LABEL[category],
      participantId: selected.participantId,
      displayName: selected.displayName,
      fundsRaised: selected.fundsRaised,
      uniqueDonors: selected.uniqueDonors,
      points: selected.points,
      membershipStart: selected.membershipStart,
      decidedBy,
      draw,
    });
  }

  return { seed, winners, skippedAlreadyWon };
}

export const PRIZE_RULES_PLAIN = [
  'Most Points Earned: funds raised times unique donors. Higher is better.',
  'Most Funds Raised: total dollars. Higher is better.',
  'Most Unique Donors: count of different donors. Higher is better.',
  'Winners are named in that order. One prize per participant: a winner is skipped in later categories.',
  'Tiebreakers for Most Points Earned: funds raised, then unique donors, then longer LGFC membership, then a recorded seeded draw.',
  'Tiebreakers for Most Funds Raised: points, then unique donors, then longer LGFC membership, then a recorded seeded draw.',
  'Tiebreakers for Most Unique Donors: points, then funds raised, then longer LGFC membership, then a recorded seeded draw.',
  'No prize name or prize description is shown. Product Authority has not defined the prizes yet.',
] as const;
