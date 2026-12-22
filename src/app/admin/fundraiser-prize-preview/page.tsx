'use client';

import React, { useCallback, useState } from 'react';
import PageShell from '@/components/PageShell';
import AdminNav from '@/components/admin/AdminNav';
import AdminStatusText from '@/components/admin/AdminStatusText';
import { adminJson } from '@/lib/adminClient';
import {
  SAMPLE_LEADERBOARD_SNAPSHOT,
  formatDollars,
  rankParticipants,
  rankTeams,
  type LeaderboardSnapshot,
} from '@/lib/givebutterSnapshot';
import {
  PRIZE_RULES_PLAIN,
  rankPrizeWinners,
  type PrizeParticipant,
} from '@/lib/fundraiser-prize-ranking';

const PREVIEW_DRAW_SEED = '4434-preview-draw';

type SnapshotResponse =
  | { ok: true; configured: false }
  | { ok: true; configured: true; snapshot: LeaderboardSnapshot };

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
    membershipStart: null,
  }));
}

export default function FundraiserPrizePreviewPage() {
  const [snapshot, setSnapshot] = useState<LeaderboardSnapshot>(SAMPLE_LEADERBOARD_SNAPSHOT);
  const [source, setSource] = useState<'sample' | 'live'>('sample');
  const [status, setStatus] = useState('Sample aggregate data. Check Givebutter to load live totals.');
  const [loading, setLoading] = useState(false);

  const loadLive = useCallback(async () => {
    setLoading(true);
    setStatus('Checking the Givebutter connection…');
    const result = await adminJson<SnapshotResponse>('/api/admin/givebutter-snapshot');
    setLoading(false);
    if (!result.ok || !result.data || result.data.ok !== true) {
      setStatus(`Error: ${result.error || 'Givebutter snapshot failed.'} Showing sample data.`);
      setSnapshot(SAMPLE_LEADERBOARD_SNAPSHOT);
      setSource('sample');
      return;
    }
    if (!result.data.configured) {
      setStatus('Givebutter is not configured on this environment. Showing sample aggregate data.');
      setSnapshot(SAMPLE_LEADERBOARD_SNAPSHOT);
      setSource('sample');
      return;
    }
    setSnapshot(result.data.snapshot);
    setSource('live');
    setStatus('Connected to Givebutter. Showing live aggregate totals. No prize text.');
  }, []);

  const ranking = rankPrizeWinners(toPrizeParticipants(snapshot), PREVIEW_DRAW_SEED);
  const participants = rankParticipants(snapshot.participants);
  const teams = rankTeams(snapshot.teams);

  return (
    <PageShell
      title="Fundraiser prize preview"
      subtitle="Admin-only Preview of the 2027 prize categories. Development and Preview only. No Production write."
    >
      <AdminNav />
      <div style={{ display: 'grid', gap: 16, marginTop: 16 }}>
        <section style={cardStyle}>
          <h2 style={{ marginTop: 0 }}>Prize categories and tiebreakers</h2>
          <ul>
            {PRIZE_RULES_PLAIN.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p>
            Membership start dates are not in the Givebutter snapshot. Tenure is applied only when a start date is
            present. This preview records the draw seed <code>{PREVIEW_DRAW_SEED}</code>.
          </p>
          <button type="button" onClick={loadLive} disabled={loading}>
            {loading ? 'Checking…' : 'Check Givebutter connection'}
          </button>
          <AdminStatusText message={status} />
          <p>
            Source: {source === 'live' ? 'live Givebutter aggregates' : 'sample aggregates'}. Campaign total:{' '}
            {formatDollars(snapshot.campaign.raised)} from {snapshot.campaign.supporters} supporters.
          </p>
        </section>

        <section style={cardStyle}>
          <h2 style={{ marginTop: 0 }}>Category leaders</h2>
          {ranking.winners.length === 0 ? (
            <p>No participants to rank.</p>
          ) : (
            ranking.winners.map((winner) => (
              <div key={winner.category} style={{ marginBottom: 12 }}>
                <strong>{winner.categoryLabel}</strong>
                <div>
                  {winner.displayName} — {formatDollars(winner.fundsRaised)}, {winner.uniqueDonors} unique donors, {winner.points}{' '}
                  points. Decided by {winner.decidedBy.replace(/-/g, ' ')}.
                </div>
                {winner.draw ? (
                  <div>
                    Seeded draw seed <code>{winner.draw.seed}</code>; candidates {winner.draw.candidateIds.join(', ')}; selected{' '}
                    {winner.draw.selectedId}.
                  </div>
                ) : null}
              </div>
            ))
          )}
        </section>

        <section style={cardStyle}>
          <h2 style={{ marginTop: 0 }}>Live leaderboard</h2>
          <h3>Participants</h3>
          <ol>
            {participants.map((row) => (
              <li key={row.id}>
                {row.displayName} — {formatDollars(row.raised)}, {row.supporters} supporters, {row.raised * row.supporters}{' '}
                points
              </li>
            ))}
          </ol>
          <h3>Teams</h3>
          {teams.length === 0 ? (
            <p>No teams in this snapshot.</p>
          ) : (
            <ol>
              {teams.map((team) => (
                <li key={team.id}>
                  {team.name} — {formatDollars(team.raised)}, {team.supporters} supporters, {team.members} members
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </PageShell>
  );
}
