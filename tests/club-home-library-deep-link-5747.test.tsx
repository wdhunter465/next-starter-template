import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import LibraryPage from '@/app/fanclub/library/page';
import ClubHomeArchiveSpotlight from '@/components/fanclub/ClubHomeArchiveSpotlight';
import ClubHomeStaticStory from '@/components/fanclub/ClubHomeStaticStory';
import ClubHomeStoryRail from '@/components/fanclub/ClubHomeStoryRail';
import { clubHomeLibraryHref, type ClubHomeStory } from '@/lib/clubHomeApi';
import { libraryStoryDestination } from '../functions/_lib/content-inventory-public';

const mockUseSearchParams = vi.fn();
const mockReplace = vi.fn();
const mockUseMemberSession = vi.fn();

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace, push: vi.fn() }),
  useSearchParams: () => mockUseSearchParams(),
  usePathname: () => '/fanclub/library',
}));

vi.mock('@/hooks/useMemberSession', () => ({
  useMemberSession: (...args: unknown[]) => mockUseMemberSession(...args),
}));

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function sampleStory(id: number, headline: string): ClubHomeStory {
  return {
    id,
    title: headline,
    headline,
    summary: `${headline} summary.`,
    credit: 'Archive',
    source_name: 'LGFC',
    year: 1939,
    tag: null,
    perspective_label: null,
    canonical: true,
    story_type: 'brief',
    image: null,
  };
}

describe('Club Home → Library deep links (#5747)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockReplace.mockReset();
    mockUseMemberSession.mockReturnValue({ isLoading: false, isAuthenticated: true });
    mockUseSearchParams.mockReturnValue(new URLSearchParams());
  });

  it('builds matching client and server story destinations (#5761 article pages)', () => {
    expect(clubHomeLibraryHref(42)).toBe('/fanclub/library/article?id=42');
    expect(libraryStoryDestination(42)).toBe('/fanclub/library/article?id=42');
    expect(clubHomeLibraryHref(null)).toBe('/fanclub/library/');
    expect(libraryStoryDestination(0)).toBe('/fanclub/library/');
  });

  it('points Archive Spotlight and its CTA at the story article URL', () => {
    render(<ClubHomeArchiveSpotlight story={sampleStory(7, 'Columbia afternoon')} />);

    const links = screen.getAllByRole('link');
    expect(links.every((link) => link.getAttribute('href') === '/fanclub/library/article?id=7')).toBe(true);
  });

  it('links the lead headline to the story article URL', () => {
    render(
      <ClubHomeStaticStory
        ariaLabel="Lead story"
        title="Lead Story"
        headline="Iron Horse lead"
        summary="Lead summary."
        href="/fanclub/library/article?id=9"
      />,
    );

    expect(screen.getByRole('link', { name: 'Iron Horse lead' })).toHaveAttribute(
      'href',
      '/fanclub/library/article?id=9',
    );
  });

  it('links each dynamic rail story to its own article URL', () => {
    render(
      <ClubHomeStoryRail
        stories={[sampleStory(11, 'Rail one'), sampleStory(12, 'Rail two')]}
      />,
    );

    expect(screen.getByRole('link', { name: 'Rail one' })).toHaveAttribute(
      'href',
      '/fanclub/library/article?id=11',
    );
    expect(screen.getByRole('link', { name: 'Rail two' })).toHaveAttribute(
      'href',
      '/fanclub/library/article?id=12',
    );
  });

  it('redirects legacy ?story= Library URLs to the article page (#5761)', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('story=5'));

    render(<LibraryPage />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/fanclub/library/article?id=5');
    });
  });
});
