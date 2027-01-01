import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  isDisagreement,
  isUseDecisionShadowEnabled,
  shadowCompare,
} from '../functions/_lib/use-decision-shadow.ts';

const MIGRATION = '0120_use_decision_shadow_log_5786.sql';
const ON = { USE_DECISION_SHADOW: 'on' };

function migrate(upTo) {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    if (upTo && f > upTo) break;
    db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return db;
}

/** Minimal D1 adapter over node:sqlite. */
function d1(sqlite) {
  return {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...values) {
          args = values;
          return stmt;
        },
        async first() {
          return sqlite.prepare(sql).get(...args) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...args) };
        },
        async run() {
          return sqlite.prepare(sql).run(...args);
        },
      };
      return stmt;
    },
  };
}

function insertContentItem(db, candidateId) {
  db.prepare(
    `INSERT INTO content_items (
      candidate_id, input_stream, title, source_url, source_name, source_domain, source_type,
      content_type, summary, rights_status, source_trust_status, relevance_status, review_status,
      publication_status, privacy_flag, privacy_review_status, review_priority
    ) VALUES (
      ?, 'public_research', 'Item', ?, 'Example', 'example.test', 'archive',
      'article', 'summary', 'unknown', 'pending', 'pending', 'pending_review',
      'not_ready', 'none', 'not_applicable', 'normal'
    )`,
  ).run(candidateId, `https://example.test/${candidateId}`);
  const id = db.prepare('SELECT id FROM content_items WHERE candidate_id = ?').get(candidateId).id;
  // 0119 creates the decision row on insert; keep this independent of that trigger.
  db.prepare(
    `INSERT INTO content_use_decision (content_item_id)
     SELECT ? WHERE NOT EXISTS (SELECT 1 FROM content_use_decision WHERE content_item_id = ?)`,
  ).run(id, id);
  // The fixture sets its own starting state; the insert trigger's default changed in 0125 (#6420).
  db.prepare("UPDATE content_use_decision SET written_permission = 'pending', interim_status = 'pending' WHERE content_item_id = ?").run(id);
  return id;
}

function setDecision(db, itemId, written, interim) {
  db.prepare(
    'UPDATE content_use_decision SET written_permission = ?, interim_status = ? WHERE content_item_id = ?',
  ).run(written, interim, itemId);
}

function logRows(db) {
  return db
    .prepare(
      'SELECT surface, asset_kind, asset_id, channel, legacy_answer, master_answer, master_reason, hit_count FROM use_decision_shadow_log ORDER BY id',
    )
    .all();
}

function compare(db, over) {
  return shadowCompare({
    db: d1(db),
    env: ON,
    surface: 'club-home',
    assetKind: 'content_item',
    channel: 'website',
    ...over,
  });
}

describe(`${MIGRATION} (#6205 / #5786)`, () => {
  it('creates the log table without touching decision or legacy counts', () => {
    const before = migrate('0119_use_decision_on_insert_5786.sql');
    const decisions = before.prepare('SELECT COUNT(*) AS n FROM content_use_decision').get().n;
    const grants = before.prepare('SELECT COUNT(*) AS n FROM permission_grants').get().n;
    before.close();
    const db = migrate();
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'use_decision_shadow_log'").get()?.name).toBe(
      'use_decision_shadow_log',
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM content_use_decision').get().n).toBe(decisions);
    expect(db.prepare('SELECT COUNT(*) AS n FROM permission_grants').get().n).toBe(grants);
    expect(db.prepare('SELECT COUNT(*) AS n FROM use_decision_shadow_log').get().n).toBe(0);
  });

  it('rejects values outside the allowed answers and kinds', () => {
    const db = migrate();
    expect(() =>
      db.exec(
        `INSERT INTO use_decision_shadow_log (surface, asset_kind, asset_id, channel, legacy_answer, master_answer)
         VALUES ('s', 'video', 1, 'website', 'permit', 'deny')`,
      ),
    ).toThrow(/CHECK|constraint/i);
    expect(() =>
      db.exec(
        `INSERT INTO use_decision_shadow_log (surface, asset_kind, asset_id, channel, legacy_answer, master_answer)
         VALUES ('s', 'photo', 1, 'website', 'pending', 'deny')`,
      ),
    ).toThrow(/CHECK|constraint/i);
  });
});

describe('shadow switch', () => {
  it('is off by default and only "on" enables it', () => {
    expect(isUseDecisionShadowEnabled(undefined)).toBe(false);
    expect(isUseDecisionShadowEnabled({})).toBe(false);
    expect(isUseDecisionShadowEnabled({ USE_DECISION_SHADOW: 'off' })).toBe(false);
    expect(isUseDecisionShadowEnabled({ USE_DECISION_SHADOW: 'true' })).toBe(false);
    expect(isUseDecisionShadowEnabled({ USE_DECISION_SHADOW: 'on' })).toBe(true);
    expect(isUseDecisionShadowEnabled({ USE_DECISION_SHADOW: ' ON ' })).toBe(true);
  });

  it('writes nothing when the switch is off or unset', async () => {
    const db = migrate();
    const id = insertContentItem(db, 'off-1');
    for (const env of [undefined, {}, { USE_DECISION_SHADOW: 'off' }]) {
      await shadowCompare({
        db: d1(db),
        env,
        surface: 'club-home',
        assetKind: 'content_item',
        assetId: id,
        channel: 'website',
        legacyAnswer: 'permit',
      });
    }
    expect(logRows(db)).toEqual([]);
  });
});

describe('shadowCompare (#6205)', () => {
  it('agreement writes nothing (permit/permit and deny/pending)', async () => {
    const db = migrate();
    const granted = insertContentItem(db, 'agree-permit');
    setDecision(db, granted, 'granted', 'granted');
    const pending = insertContentItem(db, 'agree-deny');
    await compare(db, { assetId: granted, legacyAnswer: 'permit' });
    await compare(db, { assetId: pending, legacyAnswer: 'deny' });
    expect(logRows(db)).toEqual([]);
  });

  it('records legacy permit vs master pending', async () => {
    const db = migrate();
    const id = insertContentItem(db, 'dis-pending');
    await compare(db, { assetId: id, legacyAnswer: 'permit' });
    expect(logRows(db)).toEqual([
      {
        surface: 'club-home',
        asset_kind: 'content_item',
        asset_id: id,
        channel: 'website',
        legacy_answer: 'permit',
        master_answer: 'pending',
        master_reason: 'pending',
        hit_count: 1,
      },
    ]);
  });

  it('records legacy permit vs master deny (channel excluded)', async () => {
    const db = migrate();
    const id = insertContentItem(db, 'dis-deny');
    db.prepare(
      `UPDATE content_use_decision
          SET written_permission = 'granted', interim_status = 'granted',
              approved_use = 'Website Only', permitted_website = 1, permitted_social = 0
        WHERE content_item_id = ?`,
    ).run(id);
    await compare(db, { assetId: id, channel: 'social', legacyAnswer: 'permit' });
    const rows = logRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: 'social', legacy_answer: 'permit', master_answer: 'deny', master_reason: 'channel_excluded' });
  });

  it('records legacy deny vs master permit', async () => {
    const db = migrate();
    const id = insertContentItem(db, 'dis-permit');
    setDecision(db, id, 'granted', 'granted');
    await compare(db, { assetId: id, legacyAnswer: 'deny' });
    const rows = logRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ legacy_answer: 'deny', master_answer: 'permit', master_reason: 'permit' });
  });

  it('applies the owner ceiling: no current granted agreement denies', async () => {
    const db = migrate();
    const id = insertContentItem(db, 'owner-1');
    setDecision(db, id, 'granted', 'granted');
    db.exec("INSERT INTO content_owners (display_name) VALUES ('Estate')");
    const ownerId = db.prepare("SELECT id FROM content_owners WHERE display_name = 'Estate'").get().id;
    db.prepare('INSERT INTO content_item_owners (content_item_id, owner_id, ordinal) VALUES (?, ?, 0)').run(id, ownerId);
    db.prepare("INSERT INTO content_owner_agreements (owner_id, status) VALUES (?, 'pending')").run(ownerId);

    await compare(db, { assetId: id, legacyAnswer: 'permit' });
    expect(logRows(db)[0]).toMatchObject({ master_answer: 'deny', master_reason: 'owner_ceiling' });

    db.prepare("INSERT INTO content_owner_agreements (owner_id, status, source_issue) VALUES (?, 'granted', '#6205')").run(ownerId);
    db.prepare(
      "UPDATE content_owner_agreements SET superseded_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE owner_id = ? AND status = 'pending'",
    ).run(ownerId);
    await compare(db, { assetId: id, surface: 'other', legacyAnswer: 'permit' });
    expect(logRows(db)).toHaveLength(1);
  });

  it('a repeat disagreement increments hit_count instead of adding a row', async () => {
    const db = migrate();
    const id = insertContentItem(db, 'repeat-1');
    await compare(db, { assetId: id, legacyAnswer: 'permit' });
    await compare(db, { assetId: id, legacyAnswer: 'permit' });
    await compare(db, { assetId: id, legacyAnswer: 'permit' });
    const rows = logRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0].hit_count).toBe(3);
    const seen = db.prepare('SELECT first_seen <= last_seen AS ok FROM use_decision_shadow_log').get();
    expect(seen.ok).toBe(1);
  });

  it('a missing decision row counts as pending (deny)', async () => {
    const db = migrate();
    await compare(db, { assetKind: 'photo', assetId: 987654, legacyAnswer: 'deny' });
    expect(logRows(db)).toEqual([]);
    await compare(db, { assetKind: 'photo', assetId: 987654, legacyAnswer: 'permit' });
    expect(logRows(db)).toEqual([
      expect.objectContaining({
        asset_kind: 'photo',
        asset_id: 987654,
        legacy_answer: 'permit',
        master_answer: 'pending',
        master_reason: 'no_decision_row',
      }),
    ]);
  });

  it('reads story decisions from the content_item row', async () => {
    const db = migrate();
    const id = insertContentItem(db, 'story-1');
    setDecision(db, id, 'granted', 'granted');
    await compare(db, { assetKind: 'story', assetId: id, legacyAnswer: 'permit' });
    expect(logRows(db)).toEqual([]);
  });

  it('swallows DB errors and never throws to the caller', async () => {
    const throwing = {
      prepare() {
        throw new Error('D1 down');
      },
    };
    await expect(
      shadowCompare({
        db: throwing,
        env: ON,
        surface: 's',
        assetKind: 'content_item',
        assetId: 1,
        channel: 'website',
        legacyAnswer: 'permit',
      }),
    ).resolves.toBeUndefined();

    const rejecting = {
      prepare() {
        const s = {
          bind: () => s,
          first: () => Promise.reject(new Error('read failed')),
          all: () => Promise.reject(new Error('read failed')),
          run: () => Promise.reject(new Error('write failed')),
        };
        return s;
      },
    };
    await expect(
      shadowCompare({
        db: rejecting,
        env: ON,
        surface: 's',
        assetKind: 'photo',
        assetId: 1,
        channel: 'social',
        legacyAnswer: 'deny',
      }),
    ).resolves.toBeUndefined();

    // Missing log table (migration not applied) is also swallowed.
    const pre = migrate('0119_use_decision_on_insert_5786.sql');
    await expect(
      shadowCompare({
        db: d1(pre),
        env: ON,
        surface: 's',
        assetKind: 'photo',
        assetId: 5,
        channel: 'website',
        legacyAnswer: 'permit',
      }),
    ).resolves.toBeUndefined();
  });

  it('isDisagreement treats pending as deny', () => {
    expect(isDisagreement('permit', 'permit')).toBe(false);
    expect(isDisagreement('deny', 'deny')).toBe(false);
    expect(isDisagreement('deny', 'pending')).toBe(false);
    expect(isDisagreement('permit', 'pending')).toBe(true);
    expect(isDisagreement('permit', 'deny')).toBe(true);
    expect(isDisagreement('deny', 'permit')).toBe(true);
  });
});
