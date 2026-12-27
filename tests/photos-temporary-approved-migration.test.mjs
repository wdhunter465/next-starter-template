import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const MIGRATION = 'migrations/0121_photos_temporary_approved_6358.sql';

function db() {
  const d = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql') && n < '0121').sort()) {
    d.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return d;
}
function photo(d, status) {
  d.prepare(`INSERT INTO photos (url, rights_hold, rights_status, title, is_memorabilia) VALUES ('u', 1, ?, 't', 0)`).run(status);
  const id = d.prepare('SELECT id FROM photos ORDER BY id DESC LIMIT 1').get().id;
  d.prepare('DELETE FROM content_use_decision WHERE photo_id = ?').run(id);
  return id;
}
function decide(d, id, w, i, extra = {}) {
  d.prepare(`INSERT INTO content_use_decision (photo_id, written_permission, interim_status, approved_use, permitted_website, permitted_social, identifies_minor, removal_flagged_at) VALUES (?, ?, ?, 'ALL', 1, 1, ?, ?)`)
    .run(id, w, i, extra.minor ?? 0, extra.removal ?? null);
}
const row = (d, id) => d.prepare('SELECT written_permission w, interim_status i, notes FROM content_use_decision WHERE photo_id = ?').get(id);

describe('0121 photos temporary approved (#6358)', () => {
  it('moves legacy-permitted photos to pending/granted, leaves the rest, and writes history', () => {
    const d = db();
    const held = photo(d, 'unreviewed'); decide(d, held, 'denied', 'denied');
    const pd = photo(d, 'public_domain_candidate'); decide(d, pd, 'denied', 'denied');
    const pend = photo(d, 'unreviewed'); decide(d, pend, 'pending', 'pending');
    const done = photo(d, 'permission_granted'); decide(d, done, 'granted', 'granted');
    const blocked = photo(d, 'blocked'); decide(d, blocked, 'denied', 'denied');
    const restricted = photo(d, 'copyright_restricted'); decide(d, restricted, 'pending', 'pending');
    const minor = photo(d, 'unreviewed'); decide(d, minor, 'denied', 'denied', { minor: 1 });
    const removed = photo(d, 'unreviewed'); decide(d, removed, 'denied', 'denied', { removal: '2026-12-01T00:00:00Z' });

    d.exec(readFileSync(MIGRATION, 'utf8'));

    for (const id of [held, pd, pend]) {
      expect(row(d, id)).toMatchObject({ w: 'pending', i: 'granted' });
      expect(row(d, id).notes).toContain('#6358');
    }
    expect(row(d, done)).toMatchObject({ w: 'granted', i: 'granted', notes: null });
    for (const id of [blocked, restricted, minor, removed]) {
      expect(row(d, id).i).not.toBe('granted');
    }
    const hist = d.prepare(`SELECT COUNT(*) n FROM content_use_decision_history WHERE change_kind = 'update'`).get().n;
    expect(hist).toBe(3);
    d.exec(readFileSync(MIGRATION, 'utf8'));
    expect(d.prepare(`SELECT COUNT(*) n FROM content_use_decision_history WHERE change_kind = 'update'`).get().n).toBe(3);
    d.close();
  });
});
