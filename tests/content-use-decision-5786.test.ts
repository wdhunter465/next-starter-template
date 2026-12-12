import { describe, expect, it } from 'vitest';
import {
  mapTwoColumnDecision,
  resolveContentUseDecision,
  type ContentUseDecisionRecord,
} from '../functions/_lib/content-use-decision';

const base = (over: Partial<ContentUseDecisionRecord> = {}): ContentUseDecisionRecord => ({
  writtenPermission: 'pending',
  interimStatus: 'pending',
  approvedUse: 'ALL',
  permittedWebsite: true,
  permittedSocial: true,
  ...over,
});

describe('mapTwoColumnDecision (nine-row table)', () => {
  const rows: Array<[ContentUseDecisionRecord['writtenPermission'], ContentUseDecisionRecord['interimStatus'], 'permit' | 'deny']> = [
    ['granted', 'granted', 'permit'],
    ['granted', 'pending', 'deny'],
    ['granted', 'denied', 'deny'],
    ['denied', 'granted', 'permit'],
    ['denied', 'pending', 'deny'],
    ['denied', 'denied', 'deny'],
    ['pending', 'granted', 'permit'],
    ['pending', 'pending', 'deny'],
    ['pending', 'denied', 'deny'],
  ];
  for (const [w, i, expected] of rows) {
    it(`${w}/${i} → ${expected}`, () => {
      expect(mapTwoColumnDecision(w, i)).toBe(expected);
    });
  }
});

describe('resolveContentUseDecision (#6044)', () => {
  it('denies new-record pending/pending', () => {
    const r = resolveContentUseDecision({ channel: 'website', record: base() });
    expect(r.decision).toBe('deny');
    expect(r.pending).toBe(true);
  });

  it('permits granted/granted on website and social when ALL', () => {
    const record = base({ writtenPermission: 'granted', interimStatus: 'granted' });
    expect(resolveContentUseDecision({ channel: 'website', record }).decision).toBe('permit');
    expect(resolveContentUseDecision({ channel: 'social', record }).decision).toBe('permit');
  });

  it('excludes social for Website Only (Eig-style)', () => {
    const record = base({
      writtenPermission: 'granted',
      interimStatus: 'granted',
      approvedUse: 'Website Only',
      permittedWebsite: true,
      permittedSocial: false,
    });
    expect(resolveContentUseDecision({ channel: 'website', record }).decision).toBe('permit');
    expect(resolveContentUseDecision({ channel: 'social', record }).decision).toBe('deny');
    expect(resolveContentUseDecision({ channel: 'social', record }).excludedChannels).toContain('social');
  });

  it('applies owner ceiling and Multi = strictest', () => {
    const record = base({ writtenPermission: 'granted', interimStatus: 'granted' });
    const multiDeny = resolveContentUseDecision({
      channel: 'website',
      record,
      ownerAgreements: [
        { ownerId: 1, decision: 'permit', label: 'A' },
        { ownerId: 2, decision: 'deny', label: 'B' },
      ],
    });
    expect(multiDeny.decision).toBe('deny');
    expect(multiDeny.ownerLink).toBe('Multi');

    const multiOk = resolveContentUseDecision({
      channel: 'website',
      record,
      ownerAgreements: [
        { ownerId: 1, decision: 'permit' },
        { ownerId: 2, decision: 'permit' },
      ],
    });
    expect(multiOk.decision).toBe('permit');
  });

  it('respects effective_from / effective_until', () => {
    const record = base({
      writtenPermission: 'granted',
      interimStatus: 'granted',
      effectiveFrom: '2026-06-01T00:00:00.000Z',
      effectiveUntil: '2026-06-30T23:59:59.000Z',
    });
    expect(
      resolveContentUseDecision({ channel: 'website', record, now: '2026-06-15T12:00:00.000Z' }).decision,
    ).toBe('permit');
    expect(
      resolveContentUseDecision({ channel: 'website', record, now: '2026-05-01T12:00:00.000Z' }).decision,
    ).toBe('deny');
    expect(
      resolveContentUseDecision({ channel: 'website', record, now: '2026-07-01T12:00:00.000Z' }).decision,
    ).toBe('deny');
  });

  it('applies time-limited override-permit and open-ended override-deny; deny wins', () => {
    const deniedBase = base({ writtenPermission: 'denied', interimStatus: 'denied' });
    const permitOverride = resolveContentUseDecision({
      channel: 'website',
      now: '2026-03-15T00:00:00.000Z',
      record: {
        ...deniedBase,
        overrideKind: 'permit',
        overrideStart: '2026-03-01T00:00:00.000Z',
        overrideEnd: '2026-03-31T00:00:00.000Z',
        overrideAdmin: 'pa',
        overrideReason: 'event',
        overrideBatchId: 'batch-1',
      },
    });
    expect(permitOverride.decision).toBe('permit');
    expect(permitOverride.override).toEqual({ kind: 'permit', until: '2026-03-31T00:00:00.000Z', batchId: 'batch-1' });

    const expired = resolveContentUseDecision({
      channel: 'website',
      now: '2026-04-01T00:00:00.000Z',
      record: {
        ...deniedBase,
        overrideKind: 'permit',
        overrideStart: '2026-03-01T00:00:00.000Z',
        overrideEnd: '2026-03-31T00:00:00.000Z',
        overrideAdmin: 'pa',
        overrideReason: 'event',
      },
    });
    expect(expired.decision).toBe('deny');

    const denyOverride = resolveContentUseDecision({
      channel: 'website',
      now: '2026-03-15T00:00:00.000Z',
      record: {
        ...base({ writtenPermission: 'granted', interimStatus: 'granted' }),
        overrideKind: 'deny',
        overrideStart: '2026-01-01T00:00:00.000Z',
        overrideAdmin: 'pa',
        overrideReason: 'hold',
      },
    });
    expect(denyOverride.decision).toBe('deny');
  });

  it('removal flag always denies even under override-permit', () => {
    const r = resolveContentUseDecision({
      channel: 'website',
      now: '2026-03-15T00:00:00.000Z',
      record: {
        ...base({ writtenPermission: 'granted', interimStatus: 'granted' }),
        removalFlaggedAt: '2026-03-01T00:00:00.000Z',
        removalReason: 'owner asked',
        overrideKind: 'permit',
        overrideStart: '2026-03-01T00:00:00.000Z',
        overrideEnd: '2026-03-31T00:00:00.000Z',
        overrideAdmin: 'pa',
        overrideReason: 'event',
      },
    });
    expect(r.decision).toBe('deny');
    expect(r.removalFlagged).toBe(true);
  });

  it('denies when identifiesMinor or people pictured are not permitted', () => {
    expect(
      resolveContentUseDecision({
        channel: 'website',
        record: base({ writtenPermission: 'granted', interimStatus: 'granted', identifiesMinor: true }),
      }).decision,
    ).toBe('deny');
    expect(
      resolveContentUseDecision({
        channel: 'website',
        record: base({
          writtenPermission: 'granted',
          interimStatus: 'granted',
          peoplePicturedPermitted: false,
        }),
      }).decision,
    ).toBe('deny');
  });

  it('does not import legacy gate/status modules (static allowlist check)', async () => {
    const src = await import('node:fs').then((fs) =>
      fs.readFileSync('functions/_lib/content-use-decision.ts', 'utf8'),
    );
    expect(src).not.toMatch(/content-permission-status|content-inventory-permission-gate/);
    expect(src).not.toMatch(/computeFinalStatus|isUsableOnWebsite/);
  });
});
