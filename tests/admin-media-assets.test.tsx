import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import AdminMediaAssetsPage from '@/app/admin/media-assets/page';
import { onRequestGet as mediaListGet } from '../functions/api/admin/media-assets/list';
import { onRequestPost as mediaSyncPost } from '../functions/api/admin/media-assets/sync-from-b2';
import { onRequestGet as photosGet } from '../functions/api/photos/get';
import { onRequestGet as photosListGet } from '../functions/api/photos/list';
import { ADMIN_SESSION_COOKIE, withAdminSession } from './helpers/adminSession';

const mockUsePathname = vi.hoisted(() => vi.fn(() => '/admin/media-assets'));

vi.mock('next/navigation', () => ({
  usePathname: mockUsePathname,
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function adminGetRequest(path: string, cookie: string | null = ADMIN_SESSION_COOKIE): Request {
  const headers: Record<string, string> = {};
  if (cookie) headers.Cookie = cookie;
  return new Request(`https://www.lougehrigfanclub.com${path}`, { headers });
}

function adminPostRequest(path: string, cookie: string | null = ADMIN_SESSION_COOKIE): Request {
  const headers: Record<string, string> = {};
  if (cookie) headers.Cookie = cookie;
  return new Request(`https://www.lougehrigfanclub.com${path}`, {
    method: 'POST',
    headers,
  });
}

function makeMediaDb(rows: Array<Record<string, unknown>> = []) {
  let boundLimit = 0;
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: (...args: unknown[]) => ({
        all: async () => {
          if (sql.includes('sqlite_master')) {
            return { results: [{ name: 'media_assets' }] };
          }

          if (sql.includes('FROM media_assets')) {
            boundLimit = Number(args[0]);
            return { results: rows };
          }

          return { results: [] };
        },
      }),
    })),
  };

  return {
    db,
    getBoundLimit: () => boundLimit,
  };
}

describe('admin media assets page', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUsePathname.mockReturnValue('/admin/media-assets');
  });

  it('renders admin navigation', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ ok: true, items: [] }));

    render(<AdminMediaAssetsPage />);

    expect(screen.getByRole('link', { name: 'Media Assets' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('No media assets found.')).toBeInTheDocument();
    });
  });

  it('loads media inventory on mount for a signed-in admin', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      expect(String(input)).toBe('/api/admin/media-assets/list?limit=100');

      return Promise.resolve(
        jsonResponse({
          ok: true,
          items: [
            {
              id: 7,
              media_uid: 'b2_abc',
              b2_key: 'photos/lou.jpg',
              b2_file_id: 'file-7',
              size: 42,
              etag: 'etag-7',
              ingested_at: '2026-06-02T00:00:00Z',
            },
          ],
        }),
      );
    });

    render(<AdminMediaAssetsPage />);

    await waitFor(() => {
      expect(screen.getByText('photos/lou.jpg')).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/media-assets/list?limit=100',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('announces inventory list API failures to assistive technology', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ ok: false, error: 'Database unavailable' }, 503) as never,
    );

    render(<AdminMediaAssetsPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/error: database unavailable/i);
  });

  it('posts B2 sync, reports changes, and refreshes inventory', async () => {
    let listCalls = 0;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const path = String(input);

      if (path === '/api/admin/media-assets/sync-from-b2') {
        expect(init?.method).toBe('POST');
        return Promise.resolve(
          jsonResponse({ ok: true, listed: 2, maxObjects: 2000, batches: 1, changes_reported: 1 }),
        );
      }

      listCalls += 1;
      return Promise.resolve(
        jsonResponse({
          ok: true,
          items:
            listCalls > 1
              ? [{ id: 8, media_uid: 'b2_def', b2_key: 'photos/new.jpg', size: 100 }]
              : [],
        }),
      );
    });

    render(<AdminMediaAssetsPage />);

    await waitFor(() => {
      expect(screen.getByText('No media assets found.')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Sync from B2' }));

    await waitFor(() => {
      expect(screen.getByText('B2 sync complete: listed 2 object(s), reported 1 D1 change(s).')).toBeInTheDocument();
      expect(screen.getByText('photos/new.jpg')).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/media-assets/sync-from-b2',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('shows fail-closed sync errors from the API', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      if (String(input) === '/api/admin/media-assets/sync-from-b2') {
        return Promise.resolve(jsonResponse({ ok: false, error: 'B2 secrets missing for this Pages environment' }, 503));
      }
      return Promise.resolve(jsonResponse({ ok: true, items: [] }));
    });

    render(<AdminMediaAssetsPage />);

    await waitFor(() => {
      expect(screen.getByText('No media assets found.')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Sync from B2' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/error: b2 secrets missing for this pages environment/i);
  });
});

describe('media assets admin API', () => {
  it('rejects unauthenticated list requests', async () => {
    const response = await mediaListGet({
      request: adminGetRequest('/api/admin/media-assets/list', ''),
      env: { DB: withAdminSession(makeMediaDb().db) },
    });

    expect(response.status).toBe(401);
  });

  it('fails closed when D1 is unavailable for inventory list requests', async () => {
    const response = await mediaListGet({
      request: adminGetRequest('/api/admin/media-assets/list'),
      env: {},
    });

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      error: 'Database unavailable',
    });
  });

  it('caps inventory list limits and returns media rows', async () => {
    const { db, getBoundLimit } = makeMediaDb([
      {
        id: 3,
        media_uid: 'b2_row',
        b2_key: 'photos/row.jpg',
        b2_file_id: 'file-3',
        size: 88,
        etag: 'etag-3',
        ingested_at: '2026-06-02T00:00:00Z',
      },
    ]);

    const response = await mediaListGet({
      request: adminGetRequest('/api/admin/media-assets/list?limit=9999'),
      env: { DB: withAdminSession(db) },
    });

    expect(response.status).toBe(200);
    expect(getBoundLimit()).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      items: [{ media_uid: 'b2_row', b2_key: 'photos/row.jpg' }],
    });
  });

  it('fails closed when the media_assets table is missing', async () => {
    const db = {
      prepare: vi.fn(() => ({
        bind: () => ({
          all: async () => ({ results: [] }),
        }),
      })),
    };

    const response = await mediaListGet({
      request: adminGetRequest('/api/admin/media-assets/list'),
      env: { DB: withAdminSession(db) },
    });

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      error: 'Database schema incomplete',
      missingTables: ['media_assets'],
    });
  });

  it('rejects unauthenticated B2 sync requests', async () => {
    const response = await mediaSyncPost({
      request: adminPostRequest('/api/admin/media-assets/sync-from-b2', ''),
      env: { DB: withAdminSession(makeMediaDb().db) },
    });

    expect(response.status).toBe(401);
  });

  it('fails closed when B2 secrets are missing for sync', async () => {
    const response = await mediaSyncPost({
      request: adminPostRequest('/api/admin/media-assets/sync-from-b2'),
      env: { DB: withAdminSession(makeMediaDb().db) },
    });

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      error: 'B2 secrets missing for this Pages environment',
    });
  });
});

describe('public photos read contract', () => {
  function makePhotosDb(rows: Array<Record<string, unknown>> = []) {
    function visible(sql: string, source: Array<Record<string, unknown>>) {
      let next = source.slice();
      if (sql.includes('publication_eligible = 1')) {
        next = next.filter((row) => Number(row.publication_eligible) === 1);
      }
      if (sql.includes('rights_hold = 0')) {
        next = next.filter((row) => Number(row.rights_hold ?? 1) === 0);
      }
      return next;
    }
    return {
      prepare: vi.fn((sql: string) => ({
        bind: (...args: unknown[]) => ({
          all: async () => {
            const filtered = visible(sql, rows);
            if (sql.includes('LIMIT ? OFFSET ?')) {
              const limit = Number(args[0]);
              const offset = Number(args[1]);
              return { results: filtered.slice(offset, offset + limit) };
            }
            return { results: filtered };
          },
          first: async () =>
            visible(sql, rows).find((row) => Number(row.id) === Number(args[0])) ?? null,
        }),
      })),
    };
  }

  it('returns same-origin photo addresses from the list endpoint (#5686)', async () => {
    const response = await photosListGet({
      request: new Request('https://www.lougehrigfanclub.com/api/photos/list?limit=10'),
      env: {
        DB: makePhotosDb([
          {
            id: 1,
            url: 'photos/lou.jpg',
            is_memorabilia: 0,
            description: 'Lou',
            created_at: '2026-06-01T00:00:00Z',
            rights_hold: 0,
            publication_eligible: 1,
          },
        ]),
        PUBLIC_B2_BASE_URL: 'https://cdn.example.com/lgfc',
      },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      items: [{ id: 1, url: '/api/photo-media/1' }], // #5686: same-origin through Cloudflare
    });
  });

  it('returns 404 from the get endpoint when the photo is missing', async () => {
    const response = await photosGet({
      request: new Request('https://www.lougehrigfanclub.com/api/photos/get?id=404'),
      env: { DB: makePhotosDb() },
      params: { id: '404' },
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      error: 'Not found',
    });
  });

  it('returns a photo with a same-origin address from the get endpoint (#5686)', async () => {
    const response = await photosGet({
      request: new Request('https://www.lougehrigfanclub.com/api/photos/get?id=2'),
      env: {
        DB: makePhotosDb([
          {
            id: 2,
            url: 'photos/eleanor.jpg',
            is_memorabilia: 1,
            description: 'Eleanor',
            created_at: '2026-06-01T00:00:00Z',
            rights_hold: 0,
            publication_eligible: 1,
          },
        ]),
        PUBLIC_B2_BASE_URL: 'https://cdn.example.com/lgfc',
      },
      params: { id: '2' },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      item: { id: 2, url: '/api/photo-media/2' },
    });
  });
});
