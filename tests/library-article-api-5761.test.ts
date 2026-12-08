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

function makeDb(inventory: Array<Record<string, unknown>>) {
  return {
    prepare(sql: string) {
      const bind = (..._args: unknown[]) => ({
        async first() {
          if (sql.includes('sqlite_master')) {
            if (sql.includes("name = ?")) return { name: 'content_inventory' };
            return { name: 'content_inventory' };
          }
          if (sql.includes('COUNT(1)')) return { n: inventory.filter((r) => r.status === 'published').length };
          if (sql.includes('WHERE id = ?')) {
            const id = Number(_args[0]);
            return inventory.find((row) => Number(row.id) === id) || null;
          }
          return null;
        },
        async all() {
          if (sql.includes('sqlite_master')) {
            return { results: [{ name: 'content_inventory' }] };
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
