import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { HAMBURGER_MENU_ITEMS, type HamburgerMenuVariant } from '@/components/HamburgerMenu';

/** Maps each Playwright list name to the HAMBURGER_MENU_ITEMS variant it must match. */
const E2E_LISTS: ReadonlyArray<{ constName: string; variant: HamburgerMenuVariant }> = [
  { constName: 'publicGuestItems', variant: 'public-guest' },
  { constName: 'fanclubItems', variant: 'fanclub' },
];

const E2E_SPEC = 'tests/e2e/mobile-navigation.spec.ts';

function parseStringArrayConst(source: string, constName: string): string[] {
  const match = source.match(new RegExp(`const ${constName}\\s*=\\s*\\[([\\s\\S]*?)\\];`));
  if (!match) {
    throw new Error(`Could not find const ${constName} = [...] in ${E2E_SPEC}`);
  }
  return [...match[1].matchAll(/'([^']*)'|"([^"]*)"/g)].map((m) => m[1] ?? m[2]);
}

describe('hamburger menu e2e parity (#5675)', () => {
  const e2eSource = readFileSync(E2E_SPEC, 'utf8');

  it.each(E2E_LISTS)(
    '$constName labels match HAMBURGER_MENU_ITEMS.$variant in order',
    ({ constName, variant }) => {
      const e2eLabels = parseStringArrayConst(e2eSource, constName);
      const componentLabels = HAMBURGER_MENU_ITEMS[variant].map((item) => item.label);
      expect(e2eLabels).toEqual(componentLabels);
    },
  );
});
