import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const replaceMock = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock }),
}));

import SocialRedirectPage from '@/app/social/page';

describe('#5637 /social redirects to /membership', () => {
  beforeEach(() => {
    replaceMock.mockReset();
  });

  it('replaces the address with /membership', async () => {
    render(<SocialRedirectPage />);
    expect(screen.getByText(/Redirecting to membership/i)).toBeTruthy();
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/membership');
    });
  });
});
