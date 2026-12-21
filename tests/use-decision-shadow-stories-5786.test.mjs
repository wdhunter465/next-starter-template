import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { onRequestGet as rotationPreviewGet } from '../functions/api/admin/editorial/rotation-preview.ts';
import { requireD1 } from '../functions/_lib/d1.ts';
import { composeClubHomeSelection } from '../functions/_lib/content-inventory-club-home.ts';
import {
  fetchLibraryInventoryPage,
  fetchSearchInventoryResults,
  resolveRelatedStories,
  SEARCH_SECTION,
} from '../functions/_lib/content-inventory-public.ts';
import {
  fetchRotationRankedInventory,
  shadowStoriesAfterSelection,
} from '../functions/_lib/content-inventory-rotation.ts';
import { ADMIN_SESSION_COOKIE, withAdminSession } from './helpers/adminSession.ts';

const ON = { USE_DECISION_SHADOW: 'on' };
const OFF = { USE_DECISION_SHADOW: 'off' };

function migrate() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  return db;
}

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

function countingDb(sqlite) {
  const inner = d1(sqlite);
  const prepares = [];
  return {
    prepares,
    db: {
      prepare(sql) {
        prepares.push(String(sql));
        return inner.prepare(sql);
      },
    },
  };
}

let storySeq = 0;
function insertStory(db, tag, extra = {}) {
  storySeq += 1;
  db.prepare(
    `INSERT INTO content_inventory (tag, title, text, summary, story_type, allowed_sections, source_name, credit_line, status, published_at, canonical, priority)
     VALUES (?, ?, ?, ?, ?, '["library","club_home","related_content","search"]', 'Example Archive', 'Example Archive', 'published', '2026-10-01T00:00:00Z', ?, ?)`,
  ).run(
    tag,
    extra.title ?? `Gehrig story ${tag}`,
    extra.text ?? `Gehrig story text ${tag}`,
    extra.summary ?? `Gehrig summary ${tag}`,
    extra.story_type ?? 'primary',
    extra.canonical ?? 1,
    extra.priority ?? 1,
  );
  return db.prepare('SELECT id FROM content_inventory ORDER BY id DESC LIMIT 1').get().id;
}

let itemSeq = 0;
function linkItem(db, storyId) {
  itemSeq += 1;
  db.prepare(
    `INSERT INTO content_items (
      candidate_id, input_stream, title, source_url, source_name, source_domain, source_type,
      content_type, summary, rights_status, source_trust_status, relevance_status, review_status,
      publication_status, privacy_flag, privacy_review_status, review_priority, content_inventory_id
    ) VALUES (
      ?, 'public_research', 'Item', ?, 'Example', 'example.test', 'archive',
      'article', 'summary', 'unknown', 'pending', 'pending', 'pending_review',
      'not_ready', 'none', 'not_applicable', 'normal', ?
    )`,
  ).run(`story-shadow-${itemSeq}`, `https://example.test/story-shadow-${itemSeq}`, storyId);
  return db.prepare('SELECT id FROM content_items WHERE candidate_id = ?').get(`story-shadow-${itemSeq}`).id;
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

function selectionIds(result) {
  if (Array.isArray(result)) return result.map((row) => Number(row.id));
  if (result?.items) return result.items.map((row) => Number(row.id));
  if (result?.leadRow || result?.railRows) {
    return [
      result.leadRow?.id,
      ...(result.railRows ?? []).map((row) => row.id),
      result.spotlightRow?.id,
      result.mediaFeatureRow?.id,
    ]
      .filter((id) => id != null)
      .map((id) => Number(id));
  }
  return result;
}

describe('story surface shadow (#6208 / #5786)', () => {
  it('keeps club-home, library, related, search, and rotation selection identical with shadow on and off', async () => {
    const sqlite = migrate();
    const open = insertStory(sqlite, 'open', { story_type: 'primary', priority: 5 });
    const rail = insertStory(sqlite, 'rail', { story_type: 'secondary', priority: 3 });
    const denied = insertStory(sqlite, 'denied', { story_type: 'brief', priority: 2 });
    setDecision(sqlite, linkItem(sqlite, open), 'granted', 'granted');
    setDecision(sqlite, linkItem(sqlite, rail), 'granted', 'granted');
    setDecision(sqlite, linkItem(sqlite, denied), 'denied', 'denied');
    const db = d1(sqlite);

    async function snapshot(env) {
      const club = await composeClubHomeSelection(db, new Date('2026-12-21T00:00:00Z'), env);
      const library = await fetchLibraryInventoryPage(db, { limit: 20, offset: 0, env });
      const related = await resolveRelatedStories(db, { limit: 5, env });
      const search = await fetchSearchInventoryResults(db, { sectionKey: SEARCH_SECTION, q: 'gehrig', limit: 20, env });
      const rotation = await fetchRotationRankedInventory(db, {
        sectionKey: 'library',
        limit: 20,
        includeAlternates: true,
        env,
      });
      return {
        club: selectionIds(club),
        library: selectionIds(library),
        related: related.items.map((row) => Number(row.id)),
        search: search.map((row) => Number(row.id)),
        rotation: selectionIds(rotation),
      };
    }

    const off = await snapshot(OFF);
    sqlite.prepare('DELETE FROM use_decision_shadow_log').run();
    const on = await snapshot(ON);
    expect(on).toEqual(off);
    expect(off.library).toContain(denied);
    sqlite.close();
  });

  it('logs one disagreement when a story is linked to a master-denied item', async () => {
    const sqlite = migrate();
    const storyId = insertStory(sqlite, 'master-deny');
    setDecision(sqlite, linkItem(sqlite, storyId), 'denied', 'denied');
    const db = d1(sqlite);

    const ranked = await fetchRotationRankedInventory(db, {
      sectionKey: 'library',
      limit: 20,
      includeAlternates: true,
      env: ON,
    });
    expect(ranked.items.map((row) => Number(row.id))).toContain(storyId);
    expect(logRows(sqlite)).toEqual([
      {
        surface: 'rotation',
        asset_kind: 'story',
        asset_id: storyId,
        channel: 'website',
        legacy_answer: 'permit',
        master_answer: 'deny',
        master_reason: 'deny',
        hit_count: 1,
      },
    ]);
    sqlite.close();
  });

  it('takes the strictest linked master answer', async () => {
    const sqlite = migrate();
    const storyId = insertStory(sqlite, 'mixed');
    setDecision(sqlite, linkItem(sqlite, storyId), 'granted', 'granted');
    setDecision(sqlite, linkItem(sqlite, storyId), 'denied', 'denied');
    await shadowStoriesAfterSelection(d1(sqlite), ON, 'library', [{ id: storyId }]);
    expect(logRows(sqlite)).toEqual([
      expect.objectContaining({
        surface: 'library',
        asset_kind: 'story',
        asset_id: storyId,
        legacy_answer: 'permit',
        master_answer: 'deny',
        hit_count: 1,
      }),
    ]);
    sqlite.close();
  });

  it('logs a story with no linked item as pending/deny, not as an error', async () => {
    const sqlite = migrate();
    const storyId = insertStory(sqlite, 'unlinked');
    const db = d1(sqlite);
    await expect(
      fetchLibraryInventoryPage(db, { limit: 20, offset: 0, env: ON }),
    ).resolves.toMatchObject({ total: 1 });
    const rows = logRows(sqlite).filter((row) => row.asset_id === storyId);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.legacy_answer === 'permit' && row.master_answer === 'pending')).toBe(true);
    expect(rows.some((row) => row.master_reason === 'no_linked_item')).toBe(true);
    sqlite.close();
  });

  it('makes zero extra prepare calls from the selection paths when the flag is off', async () => {
    const sqlite = migrate();
    const storyId = insertStory(sqlite, 'off');
    setDecision(sqlite, linkItem(sqlite, storyId), 'denied', 'denied');

    async function runOff(fn) {
      const counted = countingDb(sqlite);
      const result = await fn(counted.db);
      return { result, prepares: counted.prepares };
    }

    const club = await runOff((db) => composeClubHomeSelection(db, new Date('2026-12-21T00:00:00Z'), OFF));
    const library = await runOff((db) => fetchLibraryInventoryPage(db, { limit: 20, offset: 0, env: OFF }));
    const related = await runOff((db) => resolveRelatedStories(db, { limit: 5, env: OFF }));
    const search = await runOff((db) =>
      fetchSearchInventoryResults(db, { sectionKey: SEARCH_SECTION, q: 'gehrig', limit: 20, env: OFF }),
    );
    const rotation = await runOff((db) =>
      fetchRotationRankedInventory(db, { sectionKey: 'library', limit: 20, includeAlternates: true, env: OFF }),
    );
    const helper = await runOff((db) => shadowStoriesAfterSelection(db, OFF, 'club_home', [{ id: storyId }]));

    for (const result of [club, library, related, search, rotation, helper]) {
      expect(result.prepares.some((sql) => sql.includes('content_use_decision'))).toBe(false);
      expect(result.prepares.some((sql) => sql.includes('use_decision_shadow_log'))).toBe(false);
      expect(result.prepares.some((sql) => sql.includes('active_content_items'))).toBe(false);
    }
    expect(helper.prepares).toEqual([]);
    expect(logRows(sqlite)).toEqual([]);
    sqlite.close();
  });

  it('never throws to the caller when shadow D1 reads fail', async () => {
    const sqlite = migrate();
    const storyId = insertStory(sqlite, 'boom');
    setDecision(sqlite, linkItem(sqlite, storyId), 'denied', 'denied');
    const inner = d1(sqlite);
    const db = {
      prepare(sql) {
        if (String(sql).includes('active_content_items') || String(sql).includes('content_use_decision') || String(sql).includes('use_decision_shadow_log')) {
          throw new Error('shadow db down');
        }
        return inner.prepare(sql);
      },
    };
    await expect(
      fetchRotationRankedInventory(db, { sectionKey: 'library', limit: 20, includeAlternates: true, env: ON }),
    ).resolves.toMatchObject({ total: 1 });
    expect(logRows(sqlite)).toEqual([]);
    sqlite.close();
  });

  it('writes a disagreement when a live handler passes runtime env through the D1 wrapper', async () => {
    const sqlite = migrate();
    const storyId = insertStory(sqlite, 'handler-deny');
    setDecision(sqlite, linkItem(sqlite, storyId), 'denied', 'denied');
    const env = {
      DB: withAdminSession(d1(sqlite)),
      USE_DECISION_SHADOW: 'on',
    };
    const d1Binding = requireD1(env);
    expect(d1Binding.ok).toBe(true);
    expect(d1Binding.db.env).toBeUndefined();

    const response = await rotationPreviewGet({
      request: new Request('https://www.lougehrigfanclub.com/api/admin/editorial/rotation-preview?section=library', {
        headers: { Cookie: ADMIN_SESSION_COOKIE },
      }),
      env,
    });
    expect(response.status).toBe(200);
    expect(logRows(sqlite)).toEqual([
      expect.objectContaining({
        surface: 'rotation',
        asset_kind: 'story',
        asset_id: storyId,
        legacy_answer: 'permit',
        master_answer: 'deny',
        hit_count: 1,
      }),
    ]);
    sqlite.close();
  });

  it('makes zero extra shadow queries through the live handler when the flag is off', async () => {
    const sqlite = migrate();
    const storyId = insertStory(sqlite, 'handler-off');
    setDecision(sqlite, linkItem(sqlite, storyId), 'denied', 'denied');
    const counted = countingDb(sqlite);
    const env = {
      DB: withAdminSession(counted.db),
      USE_DECISION_SHADOW: 'off',
    };

    const response = await rotationPreviewGet({
      request: new Request('https://www.lougehrigfanclub.com/api/admin/editorial/rotation-preview?section=library', {
        headers: { Cookie: ADMIN_SESSION_COOKIE },
      }),
      env,
    });
    expect(response.status).toBe(200);
    expect(counted.prepares.some((sql) => sql.includes('content_use_decision'))).toBe(false);
    expect(counted.prepares.some((sql) => sql.includes('use_decision_shadow_log'))).toBe(false);
    expect(counted.prepares.some((sql) => sql.includes('active_content_items'))).toBe(false);
    expect(logRows(sqlite)).toEqual([]);
    sqlite.close();
  });
});
