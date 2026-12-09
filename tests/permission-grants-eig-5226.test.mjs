import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

function migrate(upTo) {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    if (upTo && f > upTo) break;
    db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return db;
}

describe('0103 permission_grants eig (#5226)', () => {
  it('keeps existing grants, adds the eig party and the Eig text-only grant', () => {
    const db = migrate('0102_social_ledger_handed_off_5289.sql');
    db.exec("INSERT INTO permission_grants (party,status,scope_type,scope_value) VALUES ('mlb','denied','all',NULL)");
    db.exec(readFileSync('migrations/0103_permission_grants_eig_5226.sql', 'utf8'));
    const rows = db.prepare('SELECT id, party, status, permitted_website, permitted_social, credit_wording, terms_text FROM permission_grants ORDER BY id').all();
    expect(rows[0]).toMatchObject({ id: 1, party: 'mlb', status: 'denied' });
    expect(rows[1]).toMatchObject({ party: 'eig', status: 'approved', permitted_website: 1, permitted_social: 1 });
    expect(rows[1].credit_wording).toContain('Luckiest Man');
    expect(rows[1].terms_text).toContain('No photos');
  });

  it('stays append-only and keeps the views working', () => {
    const db = migrate();
    expect(() => db.exec('DELETE FROM permission_grants WHERE party = \'eig\'')).toThrow(/append-only/);
    expect(() => db.prepare('SELECT * FROM content_item_permission_status').all()).not.toThrow();
    expect(() => db.exec("INSERT INTO permission_grants (party,status,scope_type,scope_value,permitted_website) VALUES ('nobody','approved','all',NULL,1)")).toThrow();
  });
});

describe('0112 permission_grants eig website-only (#5797)', () => {
  it('revokes the 0103 social-allowed Eig grant and appends website-only', () => {
    const db = migrate('0111_photos_processed_marker_5766.sql');
    const before = db
      .prepare(
        "SELECT id, permitted_website, permitted_social, revoked_at FROM permission_grants WHERE party = 'eig' AND revoked_at IS NULL",
      )
      .all();
    expect(before.length).toBeGreaterThanOrEqual(1);
    expect(before.some((r) => r.permitted_social === 1)).toBe(true);

    db.exec(readFileSync('migrations/0112_permission_grants_eig_website_only_5797.sql', 'utf8'));

    const active = db
      .prepare(
        "SELECT permitted_website, permitted_social, terms_text, revoked_at FROM permission_grants WHERE party = 'eig' AND revoked_at IS NULL",
      )
      .all();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ permitted_website: 1, permitted_social: 0 });
    expect(active[0].terms_text).toMatch(/Website only/i);

    const revoked = db
      .prepare(
        "SELECT permitted_social, revoked_reason FROM permission_grants WHERE party = 'eig' AND revoked_at IS NOT NULL",
      )
      .all();
    expect(revoked.some((r) => r.permitted_social === 1 && /#5797/.test(r.revoked_reason))).toBe(true);
  });

  it('keeps permission views readable after the correction', () => {
    const db = migrate();
    expect(() => db.prepare('SELECT * FROM content_item_permission_status').all()).not.toThrow();
    expect(() => db.prepare('SELECT * FROM content_item_party_grants').all()).not.toThrow();
  });
});
