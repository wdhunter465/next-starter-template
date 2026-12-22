import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import FundraiserPrizePreviewPage from '@/app/admin/fundraiser-prize-preview/page';

const mockUsePathname = vi.hoisted(() => vi.fn(() => '/admin/fundraiser-prize-preview'));

vi.mock('next/navigation', () => ({
  usePathname: mockUsePathname,
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('admin fundraiser prize preview (#4434)', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ok: true, configured: false }), { status: 200 })),
    );
  });

  it('shows the three categories, plain-language rules, and no prize names', () => {
    render(<FundraiserPrizePreviewPage />);
    expect(screen.getByRole('heading', { name: 'Fundraiser prize preview' })).toBeInTheDocument();
    expect(screen.getByText(/Most Points Earned: funds raised times unique donors/)).toBeInTheDocument();
    expect(screen.getByText(/Most Funds Raised: total dollars/)).toBeInTheDocument();
    expect(screen.getByText(/Most Unique Donors: count of different donors/)).toBeInTheDocument();
    expect(screen.getByText(/No prize name or prize description is shown/)).toBeInTheDocument();
    expect(screen.queryByText(/trophy|gift card|prize is a/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Prize Preview' })).toBeInTheDocument();
  });

  it('loads the sample leaderboard without writing Production data', async () => {
    render(<FundraiserPrizePreviewPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Check Givebutter connection' }));
    await waitFor(() => {
      expect(screen.getByText(/Givebutter is not configured/)).toBeInTheDocument();
    });
    expect(screen.getAllByText(/Sample Fundraiser A/).length).toBeGreaterThan(0);
  });
});
