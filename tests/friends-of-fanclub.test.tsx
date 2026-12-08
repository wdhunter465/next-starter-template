import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import FriendsOfFanClub from '@/components/FriendsOfFanClub';
import { apiGet } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  apiGet: vi.fn(),
}));

const mockedApiGet = vi.mocked(apiGet);

const SOCIETY_BLURB = 'A nonprofit foundation, established in 1946';
const SOCIETY_DETAIL =
  "A private 501(c)(3) foundation, established in 1946 and founded by Lou Gehrig's physician, Dr. Caldwell B. Esselstyn. It supports public health education, disease prevention, and medical research, and holds the rights to Gehrig's name, image, voice, words, and signature.";

describe('FriendsOfFanClub', () => {
  beforeEach(() => {
    mockedApiGet.mockReset();
  });

  it('renders normalized B2-backed friend images from D1 rows', async () => {
    mockedApiGet.mockResolvedValue({
      ok: true,
      items: [
        {
          id: 1,
          name: 'Live Like Lou Foundation',
          kind: 'Partner',
          blurb: 'Supporting ALS awareness.',
          url: 'https://www.livelikelou.org',
          photo_url: 'https://cdn.example.com/lgfc/friends/live-like-lou.png',
        },
      ],
    } as never);

    render(<FriendsOfFanClub />);

    const image = await screen.findByRole('img', { name: 'Live Like Lou Foundation' });
    expect(image).toHaveAttribute('src', 'https://cdn.example.com/lgfc/friends/live-like-lou.png');
    expect(screen.getByRole('link', { name: 'Visit Live Like Lou Foundation' })).toHaveAttribute(
      'href',
      'https://www.livelikelou.org',
    );
    expect(screen.queryByRole('button', { name: /More about/i })).not.toBeInTheDocument();
  });

  it('falls back to vetted partner entries when the D1 friends API is unavailable', async () => {
    mockedApiGet.mockRejectedValue(new Error('api_error_503'));

    render(<FriendsOfFanClub />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Live Like Lou Foundation' })).toBeInTheDocument();
    });

    expect(screen.getByRole('heading', { name: 'ALS Cure Project' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'The Lou Gehrig Society' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'LouGehrig.com' })).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText(SOCIETY_BLURB)).toBeInTheDocument();
    expect(screen.queryByText(SOCIETY_DETAIL)).not.toBeInTheDocument();
  });

  it('requests the homepage friends surface so LouGehrig.com is not a homepage Friend', async () => {
    mockedApiGet.mockResolvedValue({ ok: true, items: [] } as never);
    render(<FriendsOfFanClub />);
    await waitFor(() => {
      expect(mockedApiGet).toHaveBeenCalledWith('/api/friends/list?surface=homepage');
    });
  });

  it('opens Society detail in an accessible dialog and closes on Escape (#5759)', async () => {
    const user = userEvent.setup();
    mockedApiGet.mockResolvedValue({
      ok: true,
      items: [
        {
          id: 8,
          name: 'The Lou Gehrig Society',
          kind: 'charity',
          blurb: SOCIETY_BLURB,
          detail: SOCIETY_DETAIL,
          url: 'https://www.thelougehrigsociety.org/',
          photo_url: null,
        },
        {
          id: 1,
          name: 'Live Like Lou Foundation',
          kind: 'Partner',
          blurb: 'Supporting ALS awareness.',
          url: 'https://www.livelikelou.org',
          photo_url: null,
        },
      ],
    } as never);

    render(<FriendsOfFanClub />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'More about The Lou Gehrig Society' })).toBeTruthy();
      expect(screen.getByText(SOCIETY_BLURB)).toBeTruthy();
    });
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'More about The Lou Gehrig Society' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'The Lou Gehrig Society' })).toBeTruthy();
    expect(within(dialog).getByText(SOCIETY_DETAIL)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Visit The Lou Gehrig Society' })).toHaveAttribute(
      'href',
      'https://www.thelougehrigsociety.org/',
    );

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});
