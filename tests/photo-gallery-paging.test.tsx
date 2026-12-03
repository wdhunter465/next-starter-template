import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import FanclubPhotoGalleryPage from '@/app/fanclub/photo/page';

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

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}

function mockApi(listBody: (url: string) => unknown) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = urlOf(input);
    if (url.includes('/api/fanclub/photos/tags')) return jsonResponse({ ok: true, tags: [] }) as never;
    return jsonResponse(listBody(url)) as never;
  });
}

const photo = (id: number) => ({
  id,
  thumbnail_url: `https://cdn.example/${id}.jpg`,
  title: `Photo ${id}`,
  tags: '',
});

describe('Photo Gallery paging (#5667)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    mockUseMemberSession.mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
      email: 'member@example.com',
      role: 'member',
    });
  });

  it('shows the range line and disables Previous/Next when everything fits on one page', async () => {
    mockApi(() => ({ ok: true, items: [photo(3)], page: 1, page_size: 24, total: 24 }));
    render(<FanclubPhotoGalleryPage />);
    await screen.findByRole('img', { name: 'Photo 3' });
    expect(screen.getByTestId('photo-pager')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 to 24 of 24 photos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('pages through photos: page 1 asks for no page number; Next asks for page 2; Previous goes back', async () => {
    const fetchMock = mockApi((url) => {
      const page = Number(new URL(url, 'https://x.test').searchParams.get('page') || '1');
      return { ok: true, items: [photo(page * 100)], page, page_size: 24, total: 50 };
    });
    render(<FanclubPhotoGalleryPage />);

    await screen.findByRole('img', { name: 'Photo 100' });
    expect(fetchMock).toHaveBeenCalledWith('/api/fanclub/photos', { credentials: 'include', cache: 'no-store' });
    expect(screen.getByText('Showing 1 to 24 of 50 photos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('img', { name: 'Photo 200' });
    expect(fetchMock).toHaveBeenCalledWith('/api/fanclub/photos?page=2', {
      credentials: 'include',
      cache: 'no-store',
    });
    expect(screen.getByText('Showing 25 to 48 of 50 photos')).toBeInTheDocument();
    expect(window.scrollTo).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('img', { name: 'Photo 300' });
    expect(screen.getByText('Showing 49 to 50 of 50 photos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await screen.findByRole('img', { name: 'Photo 200' });
  });

  it('resets to page 1 when search filters change', async () => {
    const fetchMock = mockApi((url) => {
      const params = new URL(url, 'https://x.test').searchParams;
      const page = Number(params.get('page') || '1');
      return {
        ok: true,
        items: [photo(page * 100 + (params.get('q') ? 1 : 0))],
        page,
        page_size: 24,
        total: 50,
      };
    });
    render(<FanclubPhotoGalleryPage />);
    await screen.findByRole('img', { name: 'Photo 100' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('img', { name: 'Photo 200' });

    fireEvent.change(screen.getByPlaceholderText('Search photos…'), { target: { value: 'lou' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    await screen.findByRole('img', { name: 'Photo 101' });
    expect(fetchMock).toHaveBeenCalledWith('/api/fanclub/photos?q=lou', {
      credentials: 'include',
      cache: 'no-store',
    });
    expect(screen.getByText('Showing 1 to 24 of 50 photos')).toBeInTheDocument();
  });

  it('keeps detail deep-link unavailable handling when the id is not on the loaded page', async () => {
    mockApi(() => ({ ok: true, items: [photo(10)], page: 1, page_size: 24, total: 1 }));
    window.history.replaceState({}, '', '/fanclub/photo?id=999');
    render(<FanclubPhotoGalleryPage />);
    await screen.findByRole('img', { name: 'Photo 10' });
    await waitFor(() => {
      expect(screen.getByTestId('photo-detail-panel')).toBeInTheDocument();
    });
  });
});
