/**
 * 2027 fundraiser prize ranking (#4434).
 * Pure function: no prize names, no Givebutter calls, no Production writes.
 *
 * Points = funds raised × unique donors.
 * Winners are named in order: The Iron Horse (most points), The Rainmaker (most funds), The Rallymaker (most unique donors).
 * One winner per participant. Higher is better. Longer membership tenure wins that tiebreak.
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

export type PrizeDraw = {
  seed: string;
  /** Candidate ids in the recorded draw order used for the seeded pick. */
  drawOrder: string[];
  selectedId: string;
};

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
  draw: PrizeDraw | null;
};

export type PrizeRankingResult = {
  seed: string;
  winners: PrizeWinner[];
  skippedAlreadyWon: Array<{ category: PrizeCategoryId; participantId: string }>;
};

const CATEGORY_LABEL: Record<PrizeCategoryId, string> = {
  'most-points': 'The Iron Horse',
  'most-funds': 'The Rainmaker',
  'most-unique-donors': 'The Rallymaker',
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function prizePoints(fundsRaised: number, uniqueDonors: number): number {
  return fundsRaised * uniqueDonors;
}

function compareNumberDesc(a: number, b: number): number {
  return b - a;
}

/** Earlier start date means longer tenure. Unknown dates lose to a known date. */
function compareTenure(a: string | null, b: string | null): number {
  if (a && b) return a.localeCompare(b);
  if (a && !b) return -1;
  if (!a && b) return 1;
  return 0;
}

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Mulberry32. Deterministic from the recorded seed; never Math.random. */
function mulberry32(state: number): () => number {
  let t = state >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Recorded seeded shuffle. Same seed and same candidate ids always produce the
 * same draw order. The first id in that order is the selected winner.
 */
export function seededDrawOrder(seed: string, candidateIds: string[]): string[] {
  const order = [...candidateIds].sort((a, b) => a.localeCompare(b));
  const random = mulberry32(hashSeed(`${seed}|${order.join(',')}`));
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const swap = order[i];
    order[i] = order[j];
    order[j] = swap;
  }
  return order;
}

export function seededDrawIndex(seed: string, candidateIds: string[]): number {
  const order = seededDrawOrder(seed, candidateIds);
  return order.length === 0 ? 0 : candidateIds.indexOf(order[0]);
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
      decidedBy = runnerUp
        ? (compareForCategory(category, leader, runnerUp).decidedBy ?? 'category-metric')
        : 'category-metric';
    } else {
      const candidateIds = tied.map((row) => row.participantId);
      const drawOrder = seededDrawOrder(seed, candidateIds);
      const selectedId = drawOrder[0];
      selected = tied.find((row) => row.participantId === selectedId) ?? tied[0];
      decidedBy = 'seeded-draw';
      draw = { seed, drawOrder, selectedId: selected.participantId };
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
  'The Iron Horse (most points): funds raised times unique donors. Higher is better.',
  'The Rainmaker (most funds): total dollars. Higher is better.',
  'The Rallymaker (most donors): count of different donors. Higher is better.',
  'Winners are named in that order. One winner per participant: anyone who already won is skipped in later categories.',
  'Tiebreakers for The Iron Horse: funds raised, then unique donors, then longer LGFC membership, then a recorded seeded draw.',
  'Tiebreakers for The Rainmaker: points, then unique donors, then longer LGFC membership, then a recorded seeded draw.',
  'Tiebreakers for The Rallymaker: points, then funds raised, then longer LGFC membership, then a recorded seeded draw.',
  'Longer membership means an earlier start date. A missing start date loses that tiebreak to a known start date. Two missing dates stay tied and go to the seeded draw.',
] as const;
