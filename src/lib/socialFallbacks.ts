export type SocialFallbackPlatform = {
  id: 'facebook' | 'instagram' | 'x' | 'pinterest';
  label: string;
  href: string;
  reliabilityNote: string;
};

export const SOCIAL_WALL_WIDGET_ID = 'elfsight-app-805f3c5c-67cd-4edf-bde6-2d5978e386a8';

const SOCIAL_FALLBACK_PLATFORMS: readonly SocialFallbackPlatform[] = [
  {
    id: 'facebook',
    label: 'Facebook',
    href: 'https://www.facebook.com/LouGehrigFanClub/',
    reliabilityNote: 'Elfsight may omit Facebook posts when the widget feed is unavailable; use the official Facebook presence directly.',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    href: 'https://www.instagram.com/lougehrigfanclub/',
    reliabilityNote: 'Instagram embeds depend on third-party widget availability and CSP allowances.',
  },
  {
    id: 'x',
    label: 'X (Twitter)',
    href: 'https://x.com/GehrigFanClub',
    reliabilityNote: 'X/Twitter cards in the widget may fail independently of the rest of the social wall.',
  },
  {
    id: 'pinterest',
    label: 'Pinterest',
    href: 'https://www.pinterest.com/lougehrigfanclub/',
    reliabilityNote: 'Pinterest is optional in the Elfsight feed; the homepage must not break when it is omitted.',
  },
];

export type SocialAccountLink = {
  id: 'facebook-page' | 'facebook-group' | 'instagram' | 'x' | 'pinterest' | 'linktree';
  label: string;
  href: string;
};

/** The club's own accounts, in display order (#5631). */
export const SOCIAL_ACCOUNT_LINKS: readonly SocialAccountLink[] = [
  { id: 'facebook-page', label: 'Facebook page', href: 'https://www.facebook.com/LouGehrigFanClub/' },
  { id: 'facebook-group', label: 'Facebook group', href: 'https://www.facebook.com/groups/lougehrigfanclub/' },
  { id: 'instagram', label: 'Instagram', href: 'https://www.instagram.com/lougehrigfanclub/' },
  { id: 'x', label: 'X', href: 'https://x.com/GehrigFanClub' },
  { id: 'pinterest', label: 'Pinterest', href: 'https://www.pinterest.com/lougehrigfanclub/' },
  { id: 'linktree', label: 'Linktree (all links)', href: 'https://linktr.ee/lougehrigfanclub' },
];

export const SOCIAL_FALLBACK_HEADLINE =
  'Follow the Lou Gehrig Fan Club on the platforms below while the embedded social wall loads or when the widget is unavailable.';

export function getSocialFallbackPlatforms(): SocialFallbackPlatform[] {
  return SOCIAL_FALLBACK_PLATFORMS.map((platform) => ({ ...platform }));
}

function elementLooksRendered(node: Element): boolean {
  if (node.tagName === 'IFRAME' || node.tagName === 'IMG' || node.tagName === 'A') return true;
  if (node.childElementCount > 0) return true;
  const host = node as HTMLElement;
  if (host.clientHeight >= 80 || host.scrollHeight >= 80) return true;
  const shadow = host.shadowRoot;
  return Boolean(shadow && shadow.childElementCount > 0);
}

export function hasRenderedSocialWidget(root: ParentNode = document): boolean {
  const widget = root.querySelector(`.${SOCIAL_WALL_WIDGET_ID}`);
  if (!widget) return false;
  return elementLooksRendered(widget);
}
