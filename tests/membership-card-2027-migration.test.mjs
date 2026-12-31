import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const MIGRATION = 'migrations/0124_membership_card_2027_6402.sql';

const BODY = `Get your FREE Lou Gehrig Fan Club 2026 Membership Card! \n\nJust send a self-addressed stamped envelope (SASE) to:\n\nLou Gehrig Fan Club\nPO Box 145\nGlendora, NJ 08029\n\n* always free\n* no personal information is retained\n\nMembership cards are available while supplies last.`;

function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE membership_card_content (
    id INTEGER PRIMARY KEY, title TEXT, body_md TEXT, status TEXT, updated_at TEXT)`);
  db.prepare('INSERT INTO membership_card_content VALUES (4, ?, ?, ?, ?)').run(
    '2026 Membership Card',
    BODY,
    'posted',
    '2026-12-02 16:52:56',
  );
  return db;
}

describe('membership card text says 2027 (#6402)', () => {
  it('changes only the year in the title and body, and is idempotent', () => {
    const db = freshDb();
    const sql = readFileSync(MIGRATION, 'utf8');
    db.exec(sql);
    const once = db.prepare('SELECT * FROM membership_card_content WHERE id = 4').get();
    expect(once.title).toBe('2027 Membership Card');
    expect(once.body_md).toBe(BODY.replace('2026 Membership Card', '2027 Membership Card'));
    expect(once.status).toBe('posted');
    db.exec(sql);
    const twice = db.prepare('SELECT * FROM membership_card_content WHERE id = 4').get();
    expect(twice.body_md).toBe(once.body_md);
    expect(twice.title).toBe(once.title);
  });

  it('leaves unrelated rows alone', () => {
    const db = freshDb();
    db.prepare('INSERT INTO membership_card_content VALUES (5, ?, ?, ?, ?)').run(
      'Draft card',
      'Spring 2026 reunion notes',
      'draft',
      '2026-11-01 10:00:00',
    );
    db.exec(readFileSync(MIGRATION, 'utf8'));
    const other = db.prepare('SELECT * FROM membership_card_content WHERE id = 5').get();
    expect(other.body_md).toBe('Spring 2026 reunion notes');
    expect(other.updated_at).toBe('2026-11-01 10:00:00');
  });
});
