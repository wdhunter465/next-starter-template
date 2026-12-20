import { describe, expect, it } from 'vitest';
import { overlayLiveSnapshotForPreview, type LeaderboardSnapshot } from '../src/lib/givebutterSnapshot';

const base = {
  raisedAmount: '$0',
  goalAmount: '$10,000',
  supporterCount: '0 supporters',
  leaderboard: [{ name: 'Sample', type: 'individual' as const, funds: 1, supporters: 1, points: 2 }],
};

const snap = (over: Partial<LeaderboardSnapshot> = {}): LeaderboardSnapshot => ({
  capturedAt: '2026-12-20T20:58:18.000Z',
  campaign: { title: 'T', status: 'unpublished', raised: 1250.5, goal: 10000, supporters: 1 },
  participants: [],
  teams: [],
  ...over,
});

describe('overlayLiveSnapshotForPreview (#4430)', () => {
  it('replaces the typed-in totals with the live ones', () => {
    const out = overlayLiveSnapshotForPreview(base, snap());
    expect(out.raisedAmount).toBe('$1,250.50');
    expect(out.goalAmount).toBe('$10,000');
    expect(out.supporterCount).toBe('1 supporter');
  });

  it('drops the sample list when there are no teams yet', () => {
    expect(overlayLiveSnapshotForPreview(base, snap()).leaderboard).toEqual([]);
  });

  it('keeps the typed goal when Givebutter has none, and ranks live teams by amount raised', () => {
    const out = overlayLiveSnapshotForPreview(
      base,
      snap({
        campaign: { title: 'T', status: 'active', raised: 0, goal: null, supporters: 0 },
        teams: [
          { id: '1', name: 'B', raised: 10, goal: null, supporters: 2, members: 1 },
          { id: '2', name: 'A', raised: 50, goal: null, supporters: 5, members: 3 },
        ],
      }),
    );
    expect(out.goalAmount).toBe('$10,000');
    expect(out.supporterCount).toBe('0 supporters');
    expect(out.leaderboard.map((e) => e.name)).toEqual(['A', 'B']);
    expect(out.leaderboard[0]).toMatchObject({ type: 'team', funds: 50, supporters: 5 });
  });

  it('does not mutate the input config', () => {
    const copy = JSON.stringify(base);
    overlayLiveSnapshotForPreview(base, snap());
    expect(JSON.stringify(base)).toBe(copy);
  });
});
