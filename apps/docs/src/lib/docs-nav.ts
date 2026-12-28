/** Sidebar and "On this page" data for the docs layout. */
export interface SidebarItem {
  readonly href: string;
  readonly label: string;
}

export interface SidebarGroup {
  readonly title: string;
  readonly items: readonly SidebarItem[];
}

export interface TocItem {
  readonly slug: string;
  readonly text: string;
}

/** The guide's chapters, in reading order. */
export const GUIDE_GROUPS = [
  'Start',
  'Camera',
  'Pages and quality',
  'In production',
  'Extend',
] as const;

export type GuideGroup = (typeof GUIDE_GROUPS)[number];

export interface GuidePage {
  readonly slug: string;
  readonly title: string;
  readonly group: GuideGroup;
  /** Position within its group. */
  readonly order: number;
}

export const guideHref = (slug: string): string => `/guide/${slug}/`;

/** Groups the guide pages for the sidebar; groups without pages are left out. */
export const toSidebar = (
  pages: readonly GuidePage[],
): readonly SidebarGroup[] =>
  GUIDE_GROUPS.map((title) => ({
    title,
    items: pages
      .filter(({ group }) => group === title)
      .sort((a, b) => a.order - b.order)
      .map((page) => ({ href: guideHref(page.slug), label: page.title })),
  })).filter(({ items }) => items.length > 0);
