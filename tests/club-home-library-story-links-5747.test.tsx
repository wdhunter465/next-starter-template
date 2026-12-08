import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import LibraryPage from '@/app/fanclub/library/page';
import ClubHomeArchiveSpotlight from '@/components/fanclub/ClubHomeArchiveSpotlight';
import ClubHomeStaticStory from '@/components/fanclub/ClubHomeStaticStory';
import ClubHomeStoryRail from '@/components/fanclub/ClubHomeStoryRail';
import type { ClubHomeStory } from '@/lib/clubHomeApi';

vi.mock('@/hooks/useMemberSession', () => ({
  useMemberSession: () => ({ isLoading: false, isAuthenticated: true }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const mockSearchParams = vi.hoisted(() => ({
  get: vi.fn<(key: string) => string | null>(() => null),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => mockSearchParams,
}));

function story(partial: Partial<ClubHomeStory> & Pick<ClubHomeStory, 'id' | 'headline'>): ClubHomeStory {
  return {
    title: partial.title ?? partial.headline,
    summary: partial.summary ?? 'Summary',
    credit: partial.credit ?? null,
    source_name: partial.source_name ?? null,
    year: partial.year ?? null,
    tag: partial.tag ?? null,
    perspective_label: partial.perspective_label ?? null,
    canonical: partial.canonical ?? true,
    story_type: partial.story_type ?? 'primary',
    image: partial.image ?? null,
    id: partial.id,
    headline: partial.headline,
  };
}

describe('Club Home Library story deep links (#5747)', () => {
  beforeEach(() => {
    mockSearchParams.get.mockImplementation(() => null);
    vi.restoreAllMocks();
  });

  it('points Archive Spotlight CTA and headline at the story Library URL', () => {
    render(<ClubHomeArchiveSpotlight story={story({ id: 42, headline: 'Columbia afternoon' })} />);

    expect(screen.getByRole('link', { name: 'Explore the Gehrig Library' })).toHaveAttribute(
      'href',
      '/fanclub/library?story=42',
    );
    expect(screen.getByRole('link', { name: 'Columbia afternoon' })).toHaveAttribute(
      'href',
      '/fanclub/library?story=42',
    );
  });

  it('falls back to the generic Library when Spotlight has no story id', () => {
    render(<ClubHomeArchiveSpotlight />);
    expect(screen.getByRole('link', { name: 'Explore the Gehrig Library' })).toHaveAttribute(
      'href',
      '/fanclub/library',
    );
  });

  it('links lead and rail headlines to their own Library story URLs', () => {
    render(
      <ClubHomeStaticStory
        ariaLabel="Lead story"
        title="Lead Story"
        headline="Iron Horse lead"
        summary="Lead summary."
        href="/fanclub/library?story=7"
      />,
    );
    expect(screen.getByRole('link', { name: 'Iron Horse lead' })).toHaveAttribute(
      'href',
      '/fanclub/library?story=7',
    );

    render(
      <ClubHomeStoryRail
        stories={[
          story({ id: 11, headline: 'Rail one', summary: 'One' }),
          story({ id: 12, headline: 'Rail two', summary: 'Two' }),
        ]}
      />,
    );
    expect(screen.getByRole('link', { name: 'Rail one' })).toHaveAttribute('href', '/fanclub/library?story=11');
    expect(screen.getByRole('link', { name: 'Rail two' })).toHaveAttribute('href', '/fanclub/library?story=12');
  });

  it('loads the Library with story= and shows that article first', async () => {
    mockSearchParams.get.mockImplementation((key: string) => (key === 'story' ? '99' : null));
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          items: [
            { id: 1, title: 'Other story', content: 'Other' },
            { id: 99, title: 'Focused story', content: 'Focused body' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(<LibraryPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Focused story' })).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/fanclub/library?page=1&story=99', {
      credentials: 'include',
      cache: 'no-store',
    });
    const titles = screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent);
    expect(titles[0]).toBe('Focused story');
  });

  it('falls back to the normal Library order when the story reference is unknown', async () => {
    mockSearchParams.get.mockImplementation((key: string) => (key === 'story' ? '404' : null));
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          items: [
            { id: 1, title: 'First', content: 'A' },
            { id: 2, title: 'Second', content: 'B' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(<LibraryPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'First' })).toBeInTheDocument();
    });
    const titles = screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent);
    expect(titles).toEqual(['First', 'Second']);
  });
});
