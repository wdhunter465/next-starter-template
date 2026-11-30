import { describe, expect, it } from 'vitest';
import { CLAIMED_NO_STATUS_QUERY, lacksStatusLabel } from '../scripts/cursor-wake/poll-github.mjs';

describe('claimed Issue with no status label (#5029)', () => {
  it('names the query the ready-queue file uses for that case', () => {
    expect(CLAIMED_NO_STATUS_QUERY).toBe('is:issue is:open label:agent:cursor');
  });

  it('treats a claim with no status:* label as unlabeled', () => {
    expect(lacksStatusLabel({ labels: [{ name: 'agent:cursor' }, { name: 'team:governance' }] })).toBe(true);
    expect(lacksStatusLabel({ labels: ['agent:cursor'] })).toBe(true);
  });

  it('does not treat a status:* label as unlabeled', () => {
    expect(lacksStatusLabel({ labels: [{ name: 'agent:cursor' }, { name: 'status:active' }] })).toBe(false);
    expect(lacksStatusLabel({ labels: [{ name: 'agent:cursor' }, { name: 'status:ready' }] })).toBe(false);
    expect(lacksStatusLabel({ labels: [{ name: 'status:hold' }] })).toBe(false);
  });
});
