import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import FanclubPhotoGalleryPage from '@/app/fanclub/photo/page';
import { buildFanclubPhotoListApiUrl } from '@/lib/fanclubApi';

const mockUseMemberSession = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/useMemberSession', () => ({
  useMemberSession: mockUseMemberSession,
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

function resolveFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  if (typeof input === 'object' && input !== null && 'url' in input) {
    return (input as Request).url;
  }
  return String(input);
}

describe('#5667 photo gallery paging', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUseMemberSession.mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
      email: 'member@example.com',
      role: 'member',
    });
  });

  it('buildFanclubPhotoListApiUrl sends page only after page 1', () => {
    expect(buildFanclubPhotoListApiUrl({ page: 1 })).toBe('/api/fanclub/photos');
    expect(buildFanclubPhotoListApiUrl({ page: 2 })).toBe('/api/fanclub/photos?page=2');
    expect(buildFanclubPhotoListApiUrl({ page: 3, q: 'lou' })).toBe('/api/fanclub/photos?page=3&q=lou');
  });

  it('shows range status and moves to the next page', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = resolveFetchUrl(input);
      if (url.includes('/api/fanclub/photos/tags')) {
        return jsonResponse({ ok: true, tags: [] }) as never;
      }
      if (url.includes('page=2')) {
        return jsonResponse({
          ok: true,
          page: 2,
          page_size: 24,
          total: 30,
          items: [{ id: 25, thumbnail_url: 'https://cdn.example/b.jpg', title: 'Page two photo' }],
        }) as never;
      }
      return jsonResponse({
        ok: true,
        page: 1,
        page_size: 24,
        total: 30,
        items: [{ id: 1, thumbnail_url: 'https://cdn.example/a.jpg', title: 'Page one photo' }],
      }) as never;
    });

    render(<FanclubPhotoGalleryPage />);

    expect(await screen.findByText('Showing 1 to 24 of 30 photos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledWith('/api/fanclub/photos', { credentials: 'include', cache: 'no-store' });

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => {
      expect(screen.getByText('Showing 25 to 30 of 30 photos')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/fanclub/photos?page=2', {
      credentials: 'include',
      cache: 'no-store',
    });
    expect(screen.getByRole('img', { name: 'Page two photo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('resets to page 1 when search filters are applied', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = resolveFetchUrl(input);
      if (url.includes('/api/fanclub/photos/tags')) {
        return jsonResponse({ ok: true, tags: [] }) as never;
      }
      if (url.includes('page=2') && !url.includes('q=')) {
        return jsonResponse({
          ok: true,
          page: 2,
          page_size: 24,
          total: 40,
          items: [{ id: 25, thumbnail_url: 'https://cdn.example/b.jpg', title: 'Later page' }],
        }) as never;
      }
      if (url.includes('q=stadium')) {
        return jsonResponse({
          ok: true,
          page: 1,
          page_size: 24,
          total: 2,
          items: [{ id: 9, thumbnail_url: 'https://cdn.example/c.jpg', title: 'Stadium' }],
        }) as never;
      }
      return jsonResponse({
        ok: true,
        page: 1,
        page_size: 24,
        total: 40,
        items: [{ id: 1, thumbnail_url: 'https://cdn.example/a.jpg', title: 'First page' }],
      }) as never;
    });

    render(<FanclubPhotoGalleryPage />);
    await screen.findByText('Showing 1 to 24 of 40 photos');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Showing 25 to 40 of 40 photos');

    fireEvent.change(screen.getByPlaceholderText('Search photos…'), { target: { value: 'stadium' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

    await waitFor(() => {
      expect(screen.getByText('Showing 1 to 2 of 2 photos')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/fanclub/photos?q=stadium', {
      credentials: 'include',
      cache: 'no-store',
    });
    expect(screen.queryByText('Later page')).toBeNull();
  });

  it('uses contain framing on gallery tiles and the opened photo (#6120)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = resolveFetchUrl(input);
      if (url.includes('/api/fanclub/photos/tags')) {
        return jsonResponse({ ok: true, tags: [] }) as never;
      }
      return jsonResponse({
        ok: true,
        page: 1,
        page_size: 24,
        total: 1,
        items: [
          {
            id: 1,
            thumbnail_url: 'https://cdn.example/thumb.jpg',
            url: 'https://cdn.example/full.jpg',
            title: 'Framing sample',
          },
        ],
      }) as never;
    });

    render(<FanclubPhotoGalleryPage />);
    const tile = await screen.findByRole('img', { name: 'Framing sample' });
    expect(tile).toHaveAttribute('src', 'https://cdn.example/thumb.jpg');
    expect(tile).toHaveStyle({ objectFit: 'contain' });

    fireEvent.click(screen.getByRole('button', { name: 'Open Framing sample' }));
    const openedImages = await screen.findAllByRole('img', { name: 'Framing sample' });
    expect(openedImages).toHaveLength(2);
    const opened = openedImages.find((img) => img.getAttribute('src') === 'https://cdn.example/full.jpg');
    expect(opened).toBeTruthy();
    expect(opened).toHaveStyle({ objectFit: 'contain' });
    expect(tile).toHaveStyle({ objectFit: 'contain' });
  });
});
