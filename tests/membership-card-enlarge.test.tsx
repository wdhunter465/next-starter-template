import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import MembershipCardSection from '@/components/fanclub/MembershipCardSection';

// #6126: both printed-card images open full size from /membership and /fanclub/myprofile
// (one shared component). The small print on the card back is unreadable at page size.

describe('MembershipCardSection enlarge (#6126)', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, content: null }) }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  for (const [side, file] of [
    ['front', '/membercard-front.png'],
    ['back', '/membercard-back.png'],
  ] as const) {
    it(`opens the ${side} card full size and closes it`, async () => {
      const user = userEvent.setup();
      render(<MembershipCardSection />);

      const trigger = screen.getByRole('button', { name: `View full-size: Membership card - ${side}` });
      expect(within(trigger).getByRole('img', { name: `Membership card - ${side}` })).toHaveAttribute('src', file);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      await user.click(trigger);
      await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
      expect(within(screen.getByRole('dialog')).getByAltText(`Membership card - ${side}`)).toHaveAttribute('src', file);

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });
  }

  it('raises the inline card cap from 190 px to 320 px', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const css = readFileSync(resolve(process.cwd(), 'src/components/fanclub/MembershipCardSection.module.css'), 'utf8');
    expect(css).toMatch(/max-width:\s*min\(320px,\s*100%\)/);
  });
});
