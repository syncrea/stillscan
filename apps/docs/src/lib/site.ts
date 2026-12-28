export interface NavItem {
  readonly href: string;
  readonly label: string;
  /** Every path below this belongs to the item, for `aria-current`. */
  readonly section: string;
}

export interface SiteConfig {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly installCommand: string;
  /** Links to the source are only rendered once the repository is public. */
  readonly repositoryUrl?: string;
}

export const SITE: SiteConfig = {
  repositoryUrl: 'https://github.com/syncrea/stillscan',
  name: 'stillscan',
  title: 'stillscan: a document scanner for the browser',
  description:
    'A headless document scanner for the browser. It runs the phone camera, finds the page, stacks the sharpest frames and returns a straight, clean image. Nothing leaves the device.',
  installCommand: 'npm i @syncrea/stillscan',
};

export const FIRST_GUIDE_PAGE = '/guide/install/';

/** The main navigation. */
export const NAV: readonly NavItem[] = [
  { href: FIRST_GUIDE_PAGE, label: 'Guide', section: '/guide/' },
  { href: '/components/', label: 'Components', section: '/components/' },
  { href: '/api/', label: 'API', section: '/api/' },
  { href: '/try/', label: 'Try it', section: '/try/' },
];

export const isCurrent = ({ section }: NavItem, pathname: string): boolean =>
  pathname.startsWith(section);
