import { isFullHd, largestFourByThree } from './resolution';

describe('largestFourByThree', () => {
  it.each([
    ['takes a maximum that is roughly 4:3 as it is', 4080, 3072, 4080, 3072],
    ['cuts a wide maximum', 3840, 2160, 2880, 2160],
    ['cuts a tall maximum', 4000, 4000, 4000, 3000],
    ['does not care how the phone is held', 3072, 4080, 4080, 3072],
    ['guesses when nothing is known', undefined, undefined, 4032, 3024],
  ])('%s', (_, maxWidth, maxHeight, width, height) => {
    expect(largestFourByThree(maxWidth, maxHeight)).toEqual({
      width: { ideal: width },
      height: { ideal: height },
    });
  });
});

describe('isFullHd', () => {
  it('accepts both ways of holding the phone and nothing else', () => {
    expect(isFullHd(1920, 1080)).toBe(true);
    expect(isFullHd(1080, 1920)).toBe(true);
    expect(isFullHd(1080, 1080)).toBe(false);
    expect(isFullHd(3840, 2160)).toBe(false);
  });
});
