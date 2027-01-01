import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const MIGRATION = 'migrations/0125_temporary_approved_photos_items.sql';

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
let seq = 0;
function item(d, status) {
  seq += 1;
  d.prepare(
    `INSERT INTO content_items (
      candidate_id, input_stream, title, source_url, source_name, source_domain, source_type,
      content_type, summary, rights_status, source_trust_status, relevance_status, review_status,
      publication_status, privacy_flag, privacy_review_status, review_priority
    ) VALUES (?, 'admin_seed', ?, 'https://example.test/x', 'Example', 'example.test', 'other',
      'story', 'summary', ?, 'trusted', 'relevant', 'approved_internal_reference',
      'not_ready', 'none', 'not_applicable', 'normal')`,
  ).run(`c${seq}`, `c${seq}`, status);
  return d.prepare('SELECT id FROM content_items WHERE candidate_id = ?').get(`c${seq}`).id;
}
const prow = (d, id) => d.prepare('SELECT written_permission w, interim_status i, notes FROM content_use_decision WHERE photo_id = ?').get(id);
const irow = (d, id) => d.prepare('SELECT written_permission w, interim_status i, notes FROM content_use_decision WHERE content_item_id = ?').get(id);
const set = (d, col, id, w, i) =>
  d.prepare(`UPDATE content_use_decision SET written_permission=?, interim_status=? WHERE ${col}=?`).run(w, i, id);

describe('0125 temporary approved, pending/granted (#6420)', () => {
  it('new photos and text records arrive pending/granted; blocked and restricted stay pending/pending', () => {
    const d = db('0125');
    d.exec(readFileSync(MIGRATION, 'utf8'));
    const ok = photo(d, 'unreviewed');
    const blocked = photo(d, 'blocked');
    expect(prow(d, ok)).toMatchObject({ w: 'pending', i: 'granted' });
    expect(prow(d, ok).notes).toContain('#6420');
    expect(prow(d, blocked)).toMatchObject({ w: 'pending', i: 'pending', notes: null });
    const a = item(d, 'unknown');
    const r = item(d, 'copyright_restricted');
    expect(irow(d, a)).toMatchObject({ w: 'pending', i: 'granted' });
    expect(irow(d, r)).toMatchObject({ w: 'pending', i: 'pending' });
  });

  it('the one-off update moves pending/pending and denied rows (pending/granted stays); skips minors, removals, overrides, blocked', () => {
    const d = db('0125');
    const p1 = photo(d, 'unreviewed'); // pending/granted today
    const p2 = photo(d, 'unreviewed');
    const minor = photo(d, 'unreviewed');
    const removed = photo(d, 'unreviewed');
    const blocked = photo(d, 'blocked');
    const i1 = item(d, 'unknown');
    const i2 = item(d, 'permission_granted');
    const iBlocked = item(d, 'blocked');
    const iOverride = item(d, 'unknown');
    set(d, 'photo_id', p1, 'pending', 'granted');
    for (const id of [p2, minor, removed, blocked]) set(d, 'photo_id', id, 'pending', 'pending');
    set(d, 'content_item_id', i1, 'denied', 'denied');
    set(d, 'content_item_id', i2, 'pending', 'pending');
    set(d, 'content_item_id', iBlocked, 'denied', 'denied');
    set(d, 'content_item_id', iOverride, 'denied', 'denied');
    d.prepare(`UPDATE content_use_decision SET identifies_minor=1 WHERE photo_id=?`).run(minor);
    d.prepare(`UPDATE content_use_decision SET removal_flagged_at='2026-12-01T00:00:00Z' WHERE photo_id=?`).run(removed);
    d.prepare(
      `UPDATE content_use_decision SET override_kind='deny', override_start='2026-12-01', override_admin='a', override_reason='r' WHERE content_item_id=?`,
    ).run(iOverride);
    const hist = () => d.prepare('SELECT COUNT(*) n FROM content_use_decision_history').get().n;
    const h0 = hist();

    d.exec(readFileSync(MIGRATION, 'utf8'));

    expect(prow(d, p1)).toMatchObject({ w: 'pending', i: 'granted' });
    expect(prow(d, p2)).toMatchObject({ w: 'pending', i: 'granted' });
    expect(prow(d, minor)).toMatchObject({ w: 'pending', i: 'pending' });
    expect(prow(d, removed)).toMatchObject({ w: 'pending', i: 'pending' });
    expect(prow(d, blocked)).toMatchObject({ w: 'pending', i: 'pending' });
    expect(irow(d, i1)).toMatchObject({ w: 'pending', i: 'granted' });
    expect(irow(d, i2)).toMatchObject({ w: 'pending', i: 'granted' });
    expect(irow(d, iBlocked)).toMatchObject({ w: 'denied', i: 'denied' });
    expect(irow(d, iOverride)).toMatchObject({ w: 'denied', i: 'denied' });
    expect(hist() - h0).toBe(3);
  });

  it('is idempotent', () => {
    const d = db('0125');
    d.exec(readFileSync(MIGRATION, 'utf8'));
    d.exec(readFileSync(MIGRATION, 'utf8'));
    const id = photo(d, 'unreviewed');
    expect(prow(d, id)).toMatchObject({ w: 'pending', i: 'granted' });
    expect(d.prepare('SELECT COUNT(*) n FROM content_use_decision WHERE photo_id = ?').get(id).n).toBe(1);
  });
});
