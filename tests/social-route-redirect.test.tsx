import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import SocialRedirectPage from '@/app/social/page';

const mockRouterReplace = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockRouterReplace }),
}));

describe('/social legacy route redirect (#5637)', () => {
  it('replaces the abandoned social address with /membership', async () => {
    render(<SocialRedirectPage />);

    expect(screen.getByText('Redirecting to membership...')).toBeInTheDocument();

    await waitFor(() => {
      expect(mockRouterReplace).toHaveBeenCalledWith('/membership');
    });
  });
});
