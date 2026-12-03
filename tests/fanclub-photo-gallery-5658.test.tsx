import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import FanclubPhotoGalleryPage from '@/app/fanclub/photo/page';
import { isMachineTag, visibleTags, visibleTagText } from '@/lib/photoTags';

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

const MACHINE = 'bulk_batch:bulk-20261125-1642,phash:3a2a32323a2a323a,screenshot:ok';

/** Mocks the tags and list endpoints. `listBody` may depend on the requested URL. */
function mockApi(tags: string[], listBody: (url: string) => unknown) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = urlOf(input);
    if (url.includes('/api/fanclub/photos/tags')) return jsonResponse({ ok: true, tags }) as never;
    return jsonResponse(listBody(url)) as never;
  });
}

const photo = (id: number, tags: string) => ({ id, thumbnail_url: `https://cdn.example/${id}.jpg`, title: `Photo ${id}`, tags });

describe('machine tags helper (#5658)', () => {
  it('recognizes the machine prefixes, case-insensitively', () => {
    expect(isMachineTag('phash:2aec4a52da66b255')).toBe(true);
    expect(isMachineTag(' PHASH:ABC')).toBe(true);
    expect(isMachineTag('bulk_batch:bulk-1')).toBe(true);
    expect(isMachineTag('screenshot:ok')).toBe(true);
    expect(isMachineTag('yankees')).toBe(false);
    expect(isMachineTag('1927: murderers row')).toBe(false);
  });

  it('keeps only the human-readable tags, in order', () => {
    expect(visibleTags(`yankees,${MACHINE},1927`)).toEqual(['yankees', '1927']);
    expect(visibleTagText(`lou, history;${MACHINE}`)).toBe('lou,history');
    expect(visibleTagText(MACHINE)).toBe('');
    expect(visibleTagText(null)).toBe('');
  });
});

describe('Photo Gallery (#5658)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    mockUseMemberSession.mockReturnValue({ isLoading: false, isAuthenticated: true, email: 'member@example.com', role: 'member' });
  });

  it('shows no filter chips and no tag captions when every tag is a machine tag', async () => {
    mockApi(['phash:3a2a32323a2a323a', 'screenshot:ok', 'bulk_batch:bulk-20261125-1642'], () => ({
      ok: true,
      items: [photo(1, MACHINE)],
      page: 1,
      page_size: 24,
      total: 1,
    }));
    render(<FanclubPhotoGalleryPage />);
    await screen.findByRole('img', { name: 'Photo 1' });
    await waitFor(() => expect(screen.queryByTestId('photo-tag-filters')).toBeNull());
    expect(screen.queryByText(/phash:/)).toBeNull();
    expect(screen.queryByText(/bulk_batch:/)).toBeNull();
    expect(screen.queryByText(/Tags:/)).toBeNull();
  });

  it('still shows a real tag as a chip and a caption, without the machine tags next to it', async () => {
    mockApi(['phash:3a2a32323a2a323a', 'yankees'], () => ({
      ok: true,
      items: [photo(2, `yankees,${MACHINE}`)],
      page: 1,
      page_size: 24,
      total: 1,
    }));
    render(<FanclubPhotoGalleryPage />);
    await screen.findByRole('img', { name: 'Photo 2' });
    expect(await screen.findByRole('button', { name: 'yankees' })).toBeInTheDocument();
    expect(screen.getByText('Tags: yankees')).toBeInTheDocument();
    expect(screen.queryByText(/phash:/)).toBeNull();
  });

  it('the photo detail panel also hides the machine tags', async () => {
    mockApi(['yankees'], () => ({
      ok: true,
      items: [photo(4, `yankees,${MACHINE}`)],
      page: 1,
      page_size: 24,
      total: 1,
    }));
    render(<FanclubPhotoGalleryPage />);
    await screen.findByRole('img', { name: 'Photo 4' });
    fireEvent.click(screen.getByRole('button', { name: 'Open Photo 4' }));
    const panel = await screen.findByTestId('photo-detail-panel');
    expect(within(panel).getByText('Tags: yankees')).toBeInTheDocument();
    expect(within(panel).queryByText(/phash:/)).toBeNull();
    expect(within(panel).queryByText(/bulk_batch:/)).toBeNull();
  });

  it('has no page controls when everything fits on one page', async () => {
    mockApi([], () => ({ ok: true, items: [photo(3, '')], page: 1, page_size: 24, total: 24 }));
    render(<FanclubPhotoGalleryPage />);
    await screen.findByRole('img', { name: 'Photo 3' });
    expect(screen.queryByTestId('photo-pager')).toBeNull();
  });

  it('pages through the photos: page 1 asks for no page number, Next asks for page 2 and Previous goes back', async () => {
    const fetchMock = mockApi([], (url) => {
      const page = Number(new URL(url, 'https://x.test').searchParams.get('page') || '1');
      return { ok: true, items: [photo(page * 100, '')], page, page_size: 24, total: 50 };
    });
    render(<FanclubPhotoGalleryPage />);

    await screen.findByRole('img', { name: 'Photo 100' });
    expect(fetchMock).toHaveBeenCalledWith('/api/fanclub/photos', { credentials: 'include', cache: 'no-store' });
    expect(screen.getByText('Page 1 of 3 (50 photos)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('img', { name: 'Photo 200' });
    expect(fetchMock).toHaveBeenCalledWith('/api/fanclub/photos?page=2', { credentials: 'include', cache: 'no-store' });
    expect(screen.getByText('Page 2 of 3 (50 photos)')).toBeInTheDocument();
    expect(window.scrollTo).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('img', { name: 'Photo 300' });
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await screen.findByRole('img', { name: 'Photo 200' });
  });

  it('a new search goes back to page 1', async () => {
    const fetchMock = mockApi([], (url) => {
      const params = new URL(url, 'https://x.test').searchParams;
      const page = Number(params.get('page') || '1');
      return { ok: true, items: [photo(page * 100 + (params.get('q') ? 1 : 0), '')], page, page_size: 24, total: 50 };
    });
    render(<FanclubPhotoGalleryPage />);
    await screen.findByRole('img', { name: 'Photo 100' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('img', { name: 'Photo 200' });

    fireEvent.change(screen.getByPlaceholderText('Search photos…'), { target: { value: 'lou' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    await screen.findByRole('img', { name: 'Photo 101' });
    expect(fetchMock).toHaveBeenCalledWith('/api/fanclub/photos?q=lou', { credentials: 'include', cache: 'no-store' });
    expect(screen.getByText('Page 1 of 3 (50 photos)')).toBeInTheDocument();
  });
});
