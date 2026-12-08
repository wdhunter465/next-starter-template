import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import ClubHomeArchiveSpotlight from '@/components/fanclub/ClubHomeArchiveSpotlight';
import ClubHomeMediaFeature from '@/components/fanclub/ClubHomeMediaFeature';
import ClubHomePhotoButton, {
  clubHomeFullPhotoUrl,
  clubHomeLightboxCaption,
} from '@/components/fanclub/ClubHomePhotoLightbox';
import ClubHomeStaticStory from '@/components/fanclub/ClubHomeStaticStory';
import type { ClubHomeMediaFeature as MediaFeature, ClubHomeStory } from '@/lib/clubHomeApi';

describe('clubHomeFullPhotoUrl (#5748)', () => {
  it('uses the same-origin photo-media route when a photos.id is present', () => {
    expect(clubHomeFullPhotoUrl(42, 'https://cdn.example.com/zone.jpg')).toBe('/api/photo-media/42');
  });

  it('falls back to the zone preview when media_id is missing', () => {
    expect(clubHomeFullPhotoUrl(null, 'https://cdn.example.com/zone.jpg')).toBe('https://cdn.example.com/zone.jpg');
    expect(clubHomeFullPhotoUrl(0, 'https://cdn.example.com/zone.jpg')).toBe('https://cdn.example.com/zone.jpg');
  });
});

describe('clubHomeLightboxCaption (#5748)', () => {
  it('joins the existing credit and source wording without inventing new copy', () => {
    expect(clubHomeLightboxCaption('LGFC Archives', 'LouGehrig.com')).toBe('Credit: LGFC Archives · Source: LouGehrig.com');
    expect(clubHomeLightboxCaption('LGFC Archives', null)).toBe('Credit: LGFC Archives');
    expect(clubHomeLightboxCaption(null, null)).toBe('');
  });
});

describe('ClubHomePhotoButton (#5748)', () => {
  it('keeps the zone preview on the page and loads full-size only after open', async () => {
    const user = userEvent.setup();
    render(
      <ClubHomePhotoButton
        photo={{
          previewUrl: 'https://cdn.example.com/medium.jpg',
          mediaId: 99,
          alt: 'Lead hero photo',
          credit: 'LGFC',
          sourceName: 'Archives',
        }}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'View full-size: Lead hero photo' });
    expect(within(trigger).getByRole('img', { name: 'Lead hero photo' })).toHaveAttribute(
      'src',
      'https://cdn.example.com/medium.jpg',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(trigger);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument());

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByAltText('Lead hero photo')).toHaveAttribute('src', '/api/photo-media/99');
    expect(within(dialog).getByText(/Credit: LGFC/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Source: Archives/)).toBeInTheDocument();
  });

  it('falls back to the preview URL in the lightbox when no media_id exists', async () => {
    const user = userEvent.setup();
    render(
      <ClubHomePhotoButton
        photo={{
          previewUrl: 'https://cdn.example.com/only-zone.jpg',
          alt: 'Zone only',
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'View full-size: Zone only' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    expect(within(screen.getByRole('dialog')).getByAltText('Zone only')).toHaveAttribute(
      'src',
      'https://cdn.example.com/only-zone.jpg',
    );
  });

  it('closes on Escape and returns focus to the picture that opened it', async () => {
    const user = userEvent.setup();
    render(
      <ClubHomePhotoButton
        photo={{ previewUrl: 'https://cdn.example.com/a.jpg', mediaId: 1, alt: 'Focus return photo' }}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'View full-size: Focus return photo' });
    await user.click(trigger);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
});

describe('Club Home surfaces open the lightbox (#5748)', () => {
  it('lead / rail static story: picture opens lightbox; headline stays a Library link', async () => {
    const user = userEvent.setup();
    render(
      <ClubHomeStaticStory
        ariaLabel="Lead story"
        title="Lead Story"
        headline="Iron Horse headline"
        summary="Lead summary."
        href="/fanclub/library/article?id=12"
        image={{
          url: 'https://cdn.example.com/hero.jpg',
          alt: 'Lead hero photo',
          media_id: 12,
          credit_line: 'LGFC',
          source_name: 'Archives',
        }}
      />,
    );

    expect(screen.getByRole('link', { name: 'Iron Horse headline' })).toHaveAttribute(
      'href',
      '/fanclub/library/article?id=12',
    );
    await user.click(screen.getByRole('button', { name: 'View full-size: Lead hero photo' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    expect(within(screen.getByRole('dialog')).getByAltText('Lead hero photo')).toHaveAttribute(
      'src',
      '/api/photo-media/12',
    );
  });

  it('archive spotlight picture opens lightbox', async () => {
    const user = userEvent.setup();
    const story: ClubHomeStory = {
      id: 4,
      title: 'Spotlight',
      headline: 'Spotlight headline',
      summary: 'Spotlight summary',
      credit: 'Club',
      source_name: 'Library',
      year: null,
      tag: null,
      perspective_label: null,
      canonical: true,
      story_type: 'primary',
      image: {
        url: 'https://cdn.example.com/spotlight.jpg',
        alt: 'Spotlight photo',
        credit_line: 'Club',
        source_name: 'Library',
        rendition_size: 'thumbnail',
        media_id: 44,
      },
    };

    render(<ClubHomeArchiveSpotlight story={story} />);
    await user.click(screen.getByRole('button', { name: 'View full-size: Spotlight photo' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    expect(within(screen.getByRole('dialog')).getByAltText('Spotlight photo')).toHaveAttribute(
      'src',
      '/api/photo-media/44',
    );
  });

  it('featured photo opens lightbox with media_id', async () => {
    const user = userEvent.setup();
    const media: MediaFeature = {
      thumbnail_url: 'https://cdn.example.com/feature.jpg',
      media_rendition: 'medium',
      title: 'Featured club photo',
      description: 'A highlight.',
      credit_line: 'LGFC',
      source_name: 'Photo desk',
      href: '/fanclub/photo',
      is_memorabilia: false,
      media_id: 77,
    };

    render(<ClubHomeMediaFeature media={media} />);
    await user.click(screen.getByRole('button', { name: 'View full-size: Featured club photo' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    expect(within(screen.getByRole('dialog')).getByAltText('Featured club photo')).toHaveAttribute(
      'src',
      '/api/photo-media/77',
    );
  });
});
