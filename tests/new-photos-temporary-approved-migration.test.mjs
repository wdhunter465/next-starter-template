import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const MIGRATION = 'migrations/0123_new_photos_temporary_approved_6386.sql';

function db(before) {
  const d = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql') && n < before).sort()) {
    d.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return d;
}
function photo(d, status) {
  d.prepare(`INSERT INTO photos (url, rights_status, title, is_memorabilia) VALUES ('u', ?, 't', 0)`).run(status);
  return d.prepare('SELECT id FROM photos ORDER BY id DESC LIMIT 1').get().id;
}
const row = (d, id) =>
  d.prepare('SELECT written_permission w, interim_status i, notes FROM content_use_decision WHERE photo_id = ?').get(id);

describe('0123 new photos temporary approved (#6386)', () => {
  it('new legacy-permitted photos arrive pending/granted; blocked and restricted stay pending/pending', () => {
    const d = db('0123');
    d.exec(readFileSync(MIGRATION, 'utf8'));
    const ok = photo(d, 'unreviewed');
    const blocked = photo(d, 'blocked');
    const restricted = photo(d, 'copyright_restricted');
    expect(row(d, ok)).toMatchObject({ w: 'pending', i: 'granted' });
    expect(row(d, ok).notes).toContain('#6386');
    expect(row(d, blocked)).toMatchObject({ w: 'pending', i: 'pending', notes: null });
    expect(row(d, restricted)).toMatchObject({ w: 'pending', i: 'pending' });
  });

  it('the one-off update moves existing pending/pending photos, skips minors, removals, blocked, restricted, denied', () => {
    const d = db('0123');
    const a = photo(d, 'unreviewed');
    const minor = photo(d, 'unreviewed');
    const removed = photo(d, 'unreviewed');
    const blocked = photo(d, 'blocked');
    const denied = photo(d, 'unreviewed');
    for (const id of [a, minor, removed, blocked, denied]) {
      d.prepare(`UPDATE content_use_decision SET written_permission='pending', interim_status='pending' WHERE photo_id=?`).run(id);
    }
    d.prepare(`UPDATE content_use_decision SET identifies_minor=1 WHERE photo_id=?`).run(minor);
    d.prepare(`UPDATE content_use_decision SET removal_flagged_at='2026-12-01T00:00:00Z' WHERE photo_id=?`).run(removed);
    d.prepare(`UPDATE content_use_decision SET written_permission='denied', interim_status='denied' WHERE photo_id=?`).run(denied);
    const hist = () => d.prepare(`SELECT COUNT(*) n FROM content_use_decision_history`).get().n;
    const h0 = hist();

    d.exec(readFileSync(MIGRATION, 'utf8'));

    expect(row(d, a)).toMatchObject({ w: 'pending', i: 'granted' });
    expect(row(d, minor)).toMatchObject({ w: 'pending', i: 'pending' });
    expect(row(d, removed)).toMatchObject({ w: 'pending', i: 'pending' });
    expect(row(d, blocked)).toMatchObject({ w: 'pending', i: 'pending' });
    expect(row(d, denied)).toMatchObject({ w: 'denied', i: 'denied' });
    expect(hist() - h0).toBe(1);
  });

  it('is idempotent and leaves content_items on pending/pending', () => {
    const d = db('0123');
    d.exec(readFileSync(MIGRATION, 'utf8'));
    d.exec(readFileSync(MIGRATION, 'utf8'));
    const id = photo(d, 'unreviewed');
    expect(row(d, id)).toMatchObject({ w: 'pending', i: 'granted' });
    expect(d.prepare(`SELECT COUNT(*) n FROM content_use_decision WHERE photo_id = ?`).get(id).n).toBe(1);
  });
});
