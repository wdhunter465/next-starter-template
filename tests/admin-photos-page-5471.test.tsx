import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import AdminPhotosPage from '../src/app/admin/photos/page';

// #5471: block / restore page.

vi.mock('next/navigation', () => ({ usePathname: () => '/admin/photos' }));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('Admin photos page (#5471)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('requires a reason, then blocks a photo and reloads', async () => {
    let blocked = false;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const path = String(input);
      const method = String(init?.method || 'GET').toUpperCase();
      if (path.startsWith('/api/admin/photos/list') && method === 'GET') {
        return Promise.resolve(
          json({
            ok: true,
            total: 1,
            items: [{ id: 7, url: '/p/7.jpg', title: 'Gehrig', rights_status: blocked ? 'blocked' : 'unreviewed' }],
          }),
        );
      }
      if (path === '/api/admin/photos/block' && method === 'POST') {
        blocked = true;
        return Promise.resolve(json({ ok: true, id: 7, rights_status: 'blocked' }));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${method} ${path}`));
    });

    render(<AdminPhotosPage />);
    const button = await screen.findByRole('button', { name: 'Block photo' });

    fireEvent.click(button);
    await screen.findByText(/enter a reason for photo 7 first/);
    expect(fetchMock.mock.calls.some(([u]) => String(u) === '/api/admin/photos/block')).toBe(false);

    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Removal requested' } });
    fireEvent.click(screen.getByRole('button', { name: 'Block photo' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/photos/block',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ id: 7, blocked: true, reason: 'Removal requested' }) }),
      ),
    );
    await screen.findByRole('button', { name: 'Restore photo' });
  });

  it('shows no restore control for a copyright-restricted photo', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(json({ ok: true, total: 1, items: [{ id: 8, url: '/p/8.jpg', rights_status: 'copyright_restricted' }] })),
    );
    render(<AdminPhotosPage />);
    await screen.findByText(/cannot be restored here/);
    expect(screen.queryByRole('button', { name: /Restore photo|Block photo/ })).toBeNull();
  });

  it('offers Not yet processed and shows original vs LGFC names (#5766)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = String(input);
      if (path.includes('filter=unprocessed')) {
        return json({
          ok: true,
          total: 1,
          items: [
            {
              id: 9,
              url: 'https://cdn.example.com/old.jpg',
              preview_url: '/api/photo-media/9',
              title: 'Pad shot',
              source_filename: 'IMG_5864.png',
              display_filename: 'LGFC_9_IMG_5864.png',
              rights_status: 'unreviewed',
            },
          ],
        });
      }
      // Initial "all" load — keep empty so the unprocessed result is visible.
      return json({ ok: true, total: 0, items: [] });
    });

    const { container } = render(<AdminPhotosPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Not yet processed' }));
    expect(await screen.findByText('IMG_5864.png')).toBeTruthy();
    expect(screen.getByText('LGFC_9_IMG_5864.png')).toBeTruthy();
    // Empty alt keeps the preview out of the accessible tree — assert via DOM.
    const preview = container.querySelector('img');
    expect(preview).toHaveAttribute('src', '/api/photo-media/9');
  });

  it('offers Needs crop review and opens crop tools on demand (#5765 PR2)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = String(input);
      if (path.includes('filter=uncropped')) {
        return json({
          ok: true,
          total: 1,
          items: [
            {
              id: 11,
              url: 'https://cdn.example.com/old.jpg',
              preview_url: '/api/photo-media/11',
              original_preview_url: '/api/photo-media/11?original=1',
              source_filename: 'IMG_5864.png',
              title: 'Pad shot',
              rights_status: 'unreviewed',
              crop_decision: null,
            },
          ],
        });
      }
      return json({ ok: true, total: 0, items: [] });
    });

    render(<AdminPhotosPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Needs crop review' }));
    expect(await screen.findByText(/#11 Pad shot/)).toBeTruthy();
    // Editor is not mounted until Edit crop (avoids 60 full-size canvases).
    expect(screen.queryByRole('button', { name: 'Save crop' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit crop' }));
    expect(await screen.findByRole('button', { name: 'Save crop' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'No crop needed' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide crop tools' }));
    expect(screen.queryByRole('button', { name: 'Save crop' })).toBeNull();
  });
});
