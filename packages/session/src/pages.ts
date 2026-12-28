import { fail, succeed, type PageInfo, type Result } from '@stillscan/core';

/** What can change about a page that stays the same capture. */
export type PageChanges = Partial<Omit<PageInfo, 'id' | 'source'>>;

export const findPage = (
  pages: readonly PageInfo[],
  id: string,
): Result<PageInfo, 'unknown-page'> => {
  const page = pages.find((candidate) => candidate.id === id);
  return page ? succeed(page) : fail('unknown-page');
};

const requireNewId = (pages: readonly PageInfo[], { id }: PageInfo): void => {
  if (pages.some((page) => page.id === id)) {
    throw new Error(`stillscan: page id "${id}" is already taken`);
  }
};

const clampIndex = (index: number, max: number): number =>
  Math.min(Math.max(Math.trunc(index), 0), max);

const insertAt = (
  pages: readonly PageInfo[],
  index: number,
  page: PageInfo,
): readonly PageInfo[] => [
  ...pages.slice(0, index),
  page,
  ...pages.slice(index),
];

/** Adds a page, at the end unless an index is given. Throws when the id is taken: that would mix up two pages' pictures. */
export const addPage = (
  pages: readonly PageInfo[],
  page: PageInfo,
  index = pages.length,
): readonly PageInfo[] => {
  requireNewId(pages, page);
  return insertAt(pages, clampIndex(index, pages.length), page);
};

/**
 * Puts a new page where an old one was. The new page has its own id, so
 * nothing cached under the old id can show the wrong picture. An unknown id
 * changes nothing.
 */
export const replacePage = (
  pages: readonly PageInfo[],
  id: string,
  replacement: PageInfo,
): readonly PageInfo[] => {
  requireNewId(pages, replacement);
  return pages.some((page) => page.id === id)
    ? pages.map((page) => (page.id === id ? replacement : page))
    : pages;
};

/** Removes a page. An unknown id changes nothing. */
export const removePage = (
  pages: readonly PageInfo[],
  id: string,
): readonly PageInfo[] =>
  pages.some((page) => page.id === id)
    ? pages.filter((page) => page.id !== id)
    : pages;

/** Moves a page to an index, which is limited to the list. An unknown id changes nothing. */
export const movePage = (
  pages: readonly PageInfo[],
  id: string,
  toIndex: number,
): readonly PageInfo[] => {
  const from = pages.findIndex((page) => page.id === id);
  const to = clampIndex(toIndex, pages.length - 1);
  return from < 0 || from === to
    ? pages
    : insertAt(removePage(pages, id), to, pages[from]);
};

/** Changes what is known about a page, for example after its corners were corrected. An unknown id changes nothing. */
export const updatePage = (
  pages: readonly PageInfo[],
  id: string,
  changes: PageChanges,
): readonly PageInfo[] =>
  pages.some((page) => page.id === id)
    ? pages.map((page) => (page.id === id ? { ...page, ...changes } : page))
    : pages;
