'use client';

import React, { useMemo } from 'react';
import {
  SAMPLE_LEADERBOARD_SNAPSHOT,
  formatDollars,
  type LeaderboardSnapshot,
} from '@/lib/givebutterSnapshot';
import {
  PRIZE_RULES_PLAIN,
  rankPrizeWinners,
  type PrizeParticipant,
} from '@/lib/fundraiser-prize-ranking';

export const PREVIEW_DRAW_SEED = '4434-preview-draw';

const cardStyle: React.CSSProperties = {
  border: '1px solid rgba(0,0,0,0.12)',
  borderRadius: 16,
  padding: 18,
  background: 'var(--lgfc-bg-card)',
};

function toPrizeParticipants(snapshot: LeaderboardSnapshot): PrizeParticipant[] {
  return snapshot.participants.map((row) => ({
    participantId: row.id,
    displayName: row.displayName,
    fundsRaised: row.raised,
    uniqueDonors: row.supporters,
    // Givebutter participants have no LGFC member id. No non-personal mapping exists.
    membershipStart: null,
  }));
}

export default function PrizeRankingPreview({
  snapshot,
}: {
  snapshot: LeaderboardSnapshot | null;
}) {
  const source = snapshot ?? SAMPLE_LEADERBOARD_SNAPSHOT;
  const ranking = useMemo(
    () => rankPrizeWinners(toPrizeParticipants(source), PREVIEW_DRAW_SEED),
    [source],
  );

  return (
    <section style={cardStyle} aria-labelledby="prize-ranking-preview-heading">
      <h2 id="prize-ranking-preview-heading" style={{ marginTop: 0 }}>
        Category ranking preview
      </h2>
      <p style={{ marginTop: 0, opacity: 0.85 }}>
        Development and Preview only. Admin-only. This section uses the same Givebutter read-only
        aggregate snapshot as Leaderboard Preview. No donor personal information is stored or shown.
        Nothing here writes Production or publishes content.
      </p>
      <p>
        Membership start dates are missing for every Givebutter participant. The snapshot has no LGFC
        member id, and there is no existing non-personal mapping. Tenure is therefore not applied on
        this preview.
      </p>
      <p>
        Recorded draw seed: <code>{PREVIEW_DRAW_SEED}</code>
      </p>

      <h3>Categories and tiebreakers</h3>
      <ul>
        {PRIZE_RULES_PLAIN.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>

      <h3>Category leaders</h3>
      {ranking.winners.length === 0 ? (
        <p>No participants to rank.</p>
      ) : (
        ranking.winners.map((winner) => (
          <div key={winner.category} style={{ marginBottom: 12 }}>
            <strong>{winner.categoryLabel}</strong>
            <div>
              {winner.displayName} — {formatDollars(winner.fundsRaised)}, {winner.uniqueDonors} unique
              donors, {winner.points} points. Decided by {winner.decidedBy.replace(/-/g, ' ')}.
            </div>
            {winner.draw ? (
              <div>
                Seeded draw seed <code>{winner.draw.seed}</code>; draw order{' '}
                {winner.draw.drawOrder.join(', ')}; selected {winner.draw.selectedId}.
              </div>
            ) : null}
          </div>
        ))
      )}

      <h3>Leaderboard used for this ranking</h3>
      <p>
        Source: {snapshot ? 'live Givebutter aggregates' : 'sample aggregates until the Givebutter connection is checked'}.
      </p>
      <ol aria-label="Prize ranking leaderboard">
        {source.participants.map((row) => (
          <li key={row.id}>
            {row.displayName} — {formatDollars(row.raised)}, {row.supporters} unique donors,{' '}
            {row.raised * row.supporters} points
          </li>
        ))}
      </ol>
    </section>
  );
}
