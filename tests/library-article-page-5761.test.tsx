import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import LibraryArticlePage from '@/app/fanclub/library/article/page';
import LibraryPage from '@/app/fanclub/library/page';
import ClubHomeArchiveSpotlight from '@/components/fanclub/ClubHomeArchiveSpotlight';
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
  usePathname: () => '/fanclub/library/',
}));

vi.mock('@/hooks/useMemberSession', () => ({
  useMemberSession: (...args: unknown[]) => mockUseMemberSession(...args),
}));

vi.mock('@/components/fanclub/ClubHomePhotoLightbox', async () => {
  const actual = await vi.importActual<typeof import('@/components/fanclub/ClubHomePhotoLightbox')>(
    '@/components/fanclub/ClubHomePhotoLightbox',
  );
  return {
    ...actual,
    default: ({
      photo,
      onPreviewError,
    }: {
      photo: { alt: string; previewUrl: string };
      onPreviewError?: () => void;
    }) => (
      <button type="button" aria-label={`View full-size: ${photo.alt}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo.previewUrl} alt={photo.alt} onError={onPreviewError} />
      </button>
    ),
  };
});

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

describe('Library article pages (#5761)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockReplace.mockReset();
    mockUseMemberSession.mockReturnValue({ isLoading: false, isAuthenticated: true });
    mockUseSearchParams.mockReturnValue(new URLSearchParams());
  });

  it('builds article destinations for Club Home and server helpers', () => {
    expect(clubHomeLibraryHref(42)).toBe('/fanclub/library/article?id=42');
    expect(libraryStoryDestination(42)).toBe('/fanclub/library/article?id=42');
    expect(clubHomeLibraryHref(null)).toBe('/fanclub/library/');
  });

  it('points Club Home teasers at the article page', () => {
    render(<ClubHomeArchiveSpotlight story={sampleStory(7, 'Columbia afternoon')} />);
    const links = screen.getAllByRole('link');
    expect(links.every((link) => link.getAttribute('href') === '/fanclub/library/article?id=7')).toBe(true);

    render(
      <ClubHomeStoryRail stories={[sampleStory(11, 'Rail one'), sampleStory(12, 'Rail two')]} />,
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

  it('redirects legacy ?story= deep links to the article page', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('story=9'));
    render(<LibraryPage />);
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/fanclub/library/article?id=9');
    });
  });

  it('lists library titles as links to article pages and shows teasers', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams());
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        ok: true,
        items: [
          {
            id: 3,
            title: 'List entry',
            description: 'Short teaser only.',
            content: 'Full body that should not dominate the list.',
            author: 'Archive',
            source_name: 'LGFC',
          },
        ],
      }) as never,
    );

    render(<LibraryPage />);

    const title = await screen.findByRole('link', { name: 'List entry' });
    expect(title).toHaveAttribute('href', '/fanclub/library/article?id=3');
    expect(screen.getByText('Short teaser only.')).toBeTruthy();
  });

  it('renders full article text, picture, and next/previous links', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('id=7'));
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        ok: true,
        story: {
          id: 7,
          title: 'Columbia afternoon',
          content: 'Full Gehrig story body for members.',
          author: 'Archive credit',
          source_name: 'LGFC',
          year: 1923,
          created_at: '2026-12-01T12:00:00Z',
          source_url: 'https://example.org/columbia',
          image: {
            // Raw CDN URL must not be used as the preview when media_id is present (#5761).
            url: 'https://cdn.example.com/lgfc/medium.jpg',
            alt: 'Gehrig at Columbia',
            credit_line: 'Archive credit',
            source_name: 'LGFC',
            media_id: 88,
          },
        },
        previous: { id: 6, title: 'Earlier story' },
        next: { id: 8, title: 'Later story' },
        not_found: false,
      }) as never,
    );

    render(<LibraryArticlePage />);

    expect(await screen.findByRole('heading', { name: 'Columbia afternoon' })).toBeTruthy();
    expect(screen.getByText('Full Gehrig story body for members.')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Gehrig at Columbia' })).toHaveAttribute(
      'src',
      '/api/photo-media/88',
    );
    expect(screen.getByRole('link', { name: 'Bibliographic source' })).toHaveAttribute(
      'href',
      'https://example.org/columbia',
    );
    expect(screen.getByRole('link', { name: 'Previous: Earlier story' })).toHaveAttribute(
      'href',
      '/fanclub/library/article?id=6',
    );
    expect(screen.getByRole('link', { name: 'Next in the Library: Later story' })).toHaveAttribute(
      'href',
      '/fanclub/library/article?id=8',
    );
  });

  it('hides the picture frame when the preview fails to load (#5761)', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('id=7'));
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        ok: true,
        story: {
          id: 7,
          title: 'Columbia afternoon',
          content: 'Body',
          image: {
            url: 'https://cdn.example.com/missing.jpg',
            alt: 'Broken preview',
            media_id: 99,
          },
        },
        previous: null,
        next: null,
        not_found: false,
      }) as never,
    );

    render(<LibraryArticlePage />);

    const img = await screen.findByRole('img', { name: 'Broken preview' });
    fireEvent.error(img);
    await waitFor(() => {
      expect(screen.queryByRole('img', { name: 'Broken preview' })).toBeNull();
    });
    expect(screen.getByRole('heading', { name: 'Columbia afternoon' })).toBeTruthy();
  });

  it('shows story not found for an unknown id', async () => {
    mockUseSearchParams.mockReturnValue(new URLSearchParams('id=404'));
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ ok: true, story: null, previous: null, next: null, not_found: true }) as never,
    );

    render(<LibraryArticlePage />);

    expect(await screen.findByRole('heading', { name: 'Story not found' })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Browse the Library' })[0]).toHaveAttribute(
      'href',
      '/fanclub/library/',
    );
  });
});
