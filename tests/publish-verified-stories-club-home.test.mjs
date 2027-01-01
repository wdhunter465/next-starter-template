import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const MIGRATION = 'migrations/0126_publish_verified_stories_club_home.sql';

function db() {
  const d = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql') && n < '0126').sort()) {
    d.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return d;
}
function story(d, tag, { status = 'draft', notes = 'Pending load (#5244).', source = 'Source', credit = 'LGFC', canonical = 1, sections = '["library"]' } = {}) {
  d.prepare(
    'INSERT INTO content_inventory (tag, title, text, credit_line, source_name, status, canonical, review_notes, allowed_sections) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(tag, tag, 'text', credit, source, status, canonical, notes, sections);
}
const row = (d, tag) => d.prepare('SELECT status, allowed_sections s, published_at p, review_notes n FROM content_inventory WHERE tag = ?').get(tag);

describe('0126 publish verified stories for club_home (#6422)', () => {
  it('publishes verified drafts; leaves unverified, non-canonical, incomplete and already-published rows alone', () => {
    const d = db();
    story(d, 'verified');
    story(d, 'unverified', { notes: 'Pending load. UNVERIFIED: needs the three-source check' });
    story(d, 'noncanonical', { canonical: 0 });
    story(d, 'nosource', { source: '' });
    story(d, 'book', { status: 'published', sections: '["library","search"]' });
    d.exec(readFileSync(MIGRATION, 'utf8'));
    const v = row(d, 'verified');
    expect(v.status).toBe('published');
    expect(JSON.parse(v.s)).toEqual(['club_home', 'library', 'search', 'related_content']);
    expect(v.p).toBeTruthy();
    expect(v.n).toContain('#6422');
    for (const t of ['unverified', 'noncanonical', 'nosource']) expect(row(d, t).status).toBe('draft');
    expect(row(d, 'book')).toMatchObject({ status: 'published', s: '["library","search"]' });
  });
  it('is idempotent', () => {
    const d = db();
    story(d, 'verified');
    d.exec(readFileSync(MIGRATION, 'utf8'));
    const once = row(d, 'verified').n;
    d.exec(readFileSync(MIGRATION, 'utf8'));
    expect(row(d, 'verified').n).toBe(once);
  });
});
