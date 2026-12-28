import { expect, it } from 'vitest';

import { readRegion } from './sample';

const SOURCE = `hidden();
// #region one
first();

second();
// #endregion
// #region two
third();
// #endregion`;

it('returns only the named region', () => {
  expect(readRegion(SOURCE, 'one')).toBe('first();\n\nsecond();');
  expect(readRegion(SOURCE, 'two')).toBe('third();');
});

it('stops the build at a region that does not exist', () => {
  expect(() => readRegion(SOURCE, 'three')).toThrow('three');
});
