import { readFile } from 'node:fs/promises';

import { expect, it } from 'vitest';

import { ERROR_GROUPS, ERROR_TEXTS, HINT_TEXTS } from './codes';

const readCore = (file: string): Promise<string> =>
  readFile(
    new URL(`../../../../packages/core/src/${file}`, import.meta.url),
    'utf8',
  );

/** All words in quotes between two marks of a source file. */
const quotedBetween = (
  source: string,
  start: string,
  end: string,
): readonly string[] => {
  const from = source.indexOf(start);
  expect(from, start).toBeGreaterThanOrEqual(0);
  const part = source.slice(from, source.indexOf(end, from));
  return [...part.matchAll(/'([a-z-]+)'/g)].map(([, code]) => code);
};

it('explains every error code of the SDK, and no other', async () => {
  const codes = quotedBetween(
    await readCore('result.ts'),
    'export type ErrorCode =',
    ';',
  );
  expect(codes).toContain('permission-denied');
  expect(Object.keys(ERROR_TEXTS).sort()).toEqual([...codes].sort());
});

it('shows every error code in exactly one group', () => {
  expect(ERROR_GROUPS.flatMap(({ codes }) => Object.keys(codes))).toEqual(
    Object.keys(ERROR_TEXTS),
  );
});

it('explains every hint in the order of its priority', async () => {
  const codes = quotedBetween(
    await readCore('session.ts'),
    'export const HINT_CODES = [',
    ']',
  );
  expect(codes).toContain('no-page');
  expect(Object.keys(HINT_TEXTS)).toEqual(codes);
});
