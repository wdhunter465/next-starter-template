import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const MIGRATION = '0117_publication_placements_5795.sql';

function migrate(upTo) {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    if (upTo && f > upTo) break;
    db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return db;
}

describe('0117 publication_placements (#6046 / #5795)', () => {
  it('creates the dark placements table without changing owner or grant row counts', () => {
    const before = migrate('0116_content_owners_5818.sql');
    const owners = before.prepare('SELECT COUNT(*) AS n FROM content_owners').get().n;
    const grants = before.prepare('SELECT COUNT(*) AS n FROM permission_grants').get().n;
    before.close();

    const db = migrate();
    const tables = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name),
    );
    expect(tables.has('publication_placements')).toBe(true);
    expect(db.prepare('SELECT COUNT(*) AS n FROM content_owners').get().n).toBe(owners);
    expect(db.prepare('SELECT COUNT(*) AS n FROM permission_grants').get().n).toBe(grants);
  });

  it('requires exactly one of content_item_id or photo_id', () => {
    const db = migrate();
    expect(() =>
      db.exec(
        "INSERT INTO publication_placements (channel, platform, source) VALUES ('website', 'site', 'website_publish')",
      ),
    ).toThrow(/CHECK|constraint/i);
    expect(() =>
      db.exec(
        "INSERT INTO publication_placements (content_item_id, photo_id, channel, platform, source) VALUES (1, 1, 'website', 'site', 'website_publish')",
      ),
    ).toThrow(/CHECK|constraint/i);

    db.exec(
      "INSERT INTO publication_placements (content_item_id, channel, platform, source) VALUES (10, 'website', 'site', 'website_publish')",
    );
    db.exec(
      "INSERT INTO publication_placements (photo_id, channel, platform, source, external_id) VALUES (20, 'social_media', 'instagram', 'social_send', 'ig-1')",
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM publication_placements').get().n).toBe(2);
  });

  it('indexes all placements of an asset and open (not removed) placements', () => {
    const db = migrate();
    db.exec(
      "INSERT INTO publication_placements (content_item_id, channel, platform, source, published_at) VALUES (1, 'website', 'site', 'website_publish', '2026-01-01T00:00:00.000Z')",
    );
    db.exec(
      "INSERT INTO publication_placements (content_item_id, channel, platform, source, external_url, published_at) VALUES (1, 'social_media', 'facebook', 'social_send', 'https://facebook.com/p/1', '2026-01-02T00:00:00.000Z')",
    );
    db.exec(
      "INSERT INTO publication_placements (content_item_id, channel, platform, source, published_at) VALUES (2, 'website', 'site', 'website_publish', '2026-01-03T00:00:00.000Z')",
    );

    const forAsset = db
      .prepare(
        'SELECT platform FROM publication_placements WHERE content_item_id = 1 ORDER BY published_at',
      )
      .all()
      .map((r) => r.platform);
    expect(forAsset).toEqual(['site', 'facebook']);

    const openBefore = db
      .prepare('SELECT COUNT(*) AS n FROM publication_placements WHERE removed_at IS NULL')
      .get().n;
    expect(openBefore).toBe(3);

    const id = db
      .prepare(
        "SELECT id FROM publication_placements WHERE content_item_id = 1 AND platform = 'facebook'",
      )
      .get().id;
    db.exec(
      `UPDATE publication_placements
          SET removed_at = '2026-01-04T00:00:00.000Z',
              removal_method = 'manual',
              removal_note = 'Meta Business Suite'
        WHERE id = ${id}`,
    );

    expect(
      db.prepare('SELECT COUNT(*) AS n FROM publication_placements WHERE removed_at IS NULL').get().n,
    ).toBe(2);
    expect(
      db
        .prepare(
          'SELECT COUNT(*) AS n FROM publication_placements WHERE content_item_id = 1 AND removed_at IS NULL',
        )
        .get().n,
    ).toBe(1);
  });

  it('keeps placements append-only: record removal once, reject delete and other edits', () => {
    const db = migrate();
    db.exec(
      "INSERT INTO publication_placements (photo_id, channel, platform, source, external_id) VALUES (5, 'social_media', 'x', 'social_send', 'x-9')",
    );
    const id = db.prepare('SELECT id FROM publication_placements WHERE photo_id = 5').get().id;

    expect(() => db.exec(`DELETE FROM publication_placements WHERE id = ${id}`)).toThrow(
      /append-only/i,
    );
    expect(() =>
      db.exec(`UPDATE publication_placements SET platform = 'facebook' WHERE id = ${id}`),
    ).toThrow(/append-only/i);

    db.exec(
      `UPDATE publication_placements
          SET removed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
              removal_method = 'not_possible',
              removal_note = 'Instagram manual only'
        WHERE id = ${id}`,
    );
    expect(
      db.prepare('SELECT removal_method FROM publication_placements WHERE id = ?').get(id)
        .removal_method,
    ).toBe('not_possible');

    expect(() =>
      db.exec(
        `UPDATE publication_placements
            SET removed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                removal_method = 'manual'
          WHERE id = ${id}`,
      ),
    ).toThrow(/append-only/i);
  });

  it('rejects removed_at without removal_method', () => {
    const db = migrate();
    expect(() =>
      db.exec(
        "INSERT INTO publication_placements (content_item_id, channel, platform, source, removed_at) VALUES (3, 'website', 'site', 'website_publish', '2026-01-01T00:00:00.000Z')",
      ),
    ).toThrow(/CHECK|constraint/i);
  });

  it(`applies ${MIGRATION} after 0116`, () => {
    const db = migrate(MIGRATION);
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'publication_placements'",
        )
        .get()?.name,
    ).toBe('publication_placements');
  });
});
