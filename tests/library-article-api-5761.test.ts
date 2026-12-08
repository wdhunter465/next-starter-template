import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../functions/_lib/session', () => ({
  requireMember: async (context: { env: { DB: unknown } }) => ({
    ok: true,
    status: 200,
    body: { ok: true },
    db: context.env.DB,
    email: 'member@example.com',
    memberId: 1,
  }),
}));

import { onRequestGet as fanclubLibraryGet } from '../functions/api/fanclub/library';

function memberRequest(path: string) {
  return new Request(`https://www.lougehrigfanclub.com${path}`, {
    headers: { Cookie: 'lgfc_session=session-1' },
  });
}

function makeDb(
  inventory: Array<Record<string, unknown>>,
  media: Array<Record<string, unknown>> = [],
) {
  const knownTables = new Set(['content_inventory', 'content_inventory_media', 'photos']);
  return {
    prepare(sql: string) {
      const bind = (..._args: unknown[]) => ({
        async first() {
          if (sql.includes('sqlite_master') && sql.includes('name = ?')) {
            const table = String(_args[0] || '');
            return knownTables.has(table) ? { name: table } : null;
          }
          if (sql.includes('COUNT(1)')) return { n: inventory.filter((r) => r.status === 'published').length };
          if (sql.includes('WHERE id = ?') && !sql.includes('content_inventory_media')) {
            const id = Number(_args[0]);
            return inventory.find((row) => Number(row.id) === id) || null;
          }
          return null;
        },
        async all() {
          if (sql.includes('sqlite_master')) {
            const names = _args.length
              ? _args.map((v) => String(v)).filter((name) => knownTables.has(name))
              : ['content_inventory'];
            return { results: names.map((name) => ({ name })) };
          }
          if (sql.includes('FROM content_inventory_media')) {
            const storyIds = _args.map((v) => Number(v));
            return {
              results: media.filter((row) => storyIds.includes(Number(row.story_id))),
            };
          }
          if (sql.includes('FROM content_inventory') && sql.includes('allowed_sections')) {
            return {
              results: inventory.filter((row) => String(row.allowed_sections || '').includes('library')),
            };
          }
          return { results: inventory };
        },
        async run() {
          return {};
        },
      });
      return { bind, first: bind().first, all: bind().all, run: bind().run };
    },
    async batch() {
      return [];
    },
  };
}

describe('GET /api/fanclub/library?id= (#5761)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the article with previous/next in Library rank order', async () => {
    const inventory = [
      {
        id: 1,
        title: 'First',
        text: 'Body one',
        summary: 'Sum one',
        credit_line: 'Credit',
        source_name: 'Source',
        source_url: 'https://example.org/1',
        status: 'published',
        allowed_sections: '["library"]',
        priority: 1,
        canonical: 1,
        updated_at: '2026-12-03T00:00:00Z',
      },
      {
        id: 2,
        title: 'Second',
        text: 'Body two',
        summary: 'Sum two',
        credit_line: 'Credit',
        source_name: 'Source',
        source_url: 'https://example.org/2',
        status: 'published',
        allowed_sections: '["library"]',
        priority: 1,
        canonical: 1,
        updated_at: '2026-12-02T00:00:00Z',
      },
      {
        id: 3,
        title: 'Third',
        text: 'Body three',
        summary: 'Sum three',
        credit_line: 'Credit',
        source_name: 'Source',
        status: 'published',
        allowed_sections: '["library"]',
        priority: 1,
        canonical: 1,
        updated_at: '2026-12-01T00:00:00Z',
      },
    ];

    const response = await fanclubLibraryGet({
      request: memberRequest('/api/fanclub/library?id=2'),
      env: { DB: makeDb(inventory) },
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.not_found).toBe(false);
    expect(body.story).toMatchObject({ id: 2, title: 'Second', content: 'Body two' });
    expect(body.previous).toMatchObject({ id: 1, title: 'First' });
    expect(body.next).toMatchObject({ id: 3, title: 'Third' });
  });

  it('returns image.url as same-origin /api/photo-media/<id> (#5761 PROBLEM FOUND)', async () => {
    const inventory = [
      {
        id: 2,
        title: 'Second',
        text: 'Body two',
        summary: 'Sum two',
        credit_line: 'Credit',
        source_name: 'Source',
        status: 'published',
        allowed_sections: '["library"]',
        priority: 1,
        canonical: 1,
        updated_at: '2026-12-02T00:00:00Z',
      },
    ];
    const media = [
      {
        id: 1,
        story_id: 2,
        media_id: 88,
        media_role: 'primary_image',
        display_order: 0,
        caption: 'Gehrig at Columbia',
        alt_text: 'Gehrig at Columbia',
        source_name: 'LGFC',
        credit_line: 'Archive',
        url: 'https://cdn.example.com/raw-should-not-appear.jpg',
      },
    ];

    const response = await fanclubLibraryGet({
      request: memberRequest('/api/fanclub/library?id=2'),
      env: { DB: makeDb(inventory, media) },
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.story.image).toMatchObject({
      url: '/api/photo-media/88',
      media_id: 88,
      alt: 'Gehrig at Columbia',
    });
    expect(String(body.story.image.url)).not.toContain('cdn.example.com');
  });

  it('returns not_found for an unpublished id', async () => {
    const response = await fanclubLibraryGet({
      request: memberRequest('/api/fanclub/library?id=404'),
      env: {
        DB: makeDb([
          {
            id: 1,
            title: 'Only',
            text: 'Body',
            credit_line: 'Credit',
            source_name: 'Source',
            status: 'published',
            allowed_sections: '["library"]',
            updated_at: '2026-12-01T00:00:00Z',
          },
        ]),
      },
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.not_found).toBe(true);
    expect(body.story).toBeNull();
  });
});
