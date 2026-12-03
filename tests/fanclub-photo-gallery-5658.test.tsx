import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import FanclubPhotoGalleryPage from '@/app/fanclub/photo/page';
import { isInternalPhotoTag, memberFacingTags } from '@/lib/photoTags';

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

describe('screenshot tags are hidden too (#5658)', () => {
  it('treats screenshot: as an internal prefix next to phash: and bulk_batch:', () => {
    expect(isInternalPhotoTag('screenshot:ok')).toBe(true);
    expect(isInternalPhotoTag(' SCREENSHOT:check')).toBe(true);
    expect(isInternalPhotoTag('phash:2aec4a52da66b255')).toBe(true);
    expect(isInternalPhotoTag('bulk_batch:bulk-1')).toBe(true);
    expect(isInternalPhotoTag('yankees')).toBe(false);
  });

  it('keeps only the member-facing tags, in order', () => {
    expect(memberFacingTags(`yankees,${MACHINE},1927`)).toEqual(['yankees', '1927']);
    expect(memberFacingTags(MACHINE)).toEqual([]);
    expect(memberFacingTags(null)).toEqual([]);
  });
});

describe('Photo Gallery hides screenshot and other internal tags (#5658)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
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
    await waitFor(() => expect(screen.queryByText('Tag filters')).toBeNull());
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
});
