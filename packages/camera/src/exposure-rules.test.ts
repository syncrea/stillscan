import {
  guessProduct,
  hasFollowed,
  planExposure,
  productOf,
  readLimits,
  type ExposureLimits,
} from './exposure-rules';

const phone = {
  exposureMode: ['continuous', 'manual'],
  exposureTime: { min: 0.26, max: 160000, step: 1 },
  iso: { min: 21, max: 5333, step: 1 },
  exposureCompensation: { min: -4, max: 4, step: 1 / 6 },
};
const limits = readLimits(phone) as ExposureLimits;

describe('readLimits', () => {
  it('reads the units of the specification', () => {
    expect(limits.time.max).toBe(16000);
    expect(limits.iso).toEqual({ min: 21, max: 5333 });
    expect(limits.compensation).toEqual({ min: -4, max: 4 });
  });

  it('names what is missing', () => {
    expect(readLimits({})).toEqual({
      missing: ['exposureMode "manual"', 'exposureTime', 'iso'],
    });
    expect(
      readLimits({ ...phone, exposureMode: ['continuous'], iso: undefined }),
    ).toEqual({ missing: ['exposureMode "manual"', 'iso'] });
  });
});

it('accepts a change that a tone curve bends, and no smaller one', () => {
  expect(hasFollowed(0.4, 0.25)).toBe(true);
  expect(hasFollowed(1.02, 0.25)).toBe(false);
  expect(hasFollowed(1.3, 0.25)).toBe(false);
  expect(hasFollowed(2.5, 4)).toBe(true);
});

describe('planExposure', () => {
  it.each([
    // Under a lamp the ISO makes up for the short time.
    [9100, 10, { time: 10, iso: 910 }],
    [9100, 5, { time: 5, iso: 1820 }],
    // In dim light the time gets longer in steps of 10 ms ...
    [18_000, 5, { time: 10, iso: 1800 }],
    [30_000, 10, { time: 20, iso: 1500 }],
    [55_000, 10, { time: 30, iso: 1833 }],
    // ... but not for the last bit of light: that would be worse than a page a little darker ...
    [24_000, 10, { time: 10, iso: 2000 }],
    [12_000, 5, { time: 5, iso: 2000 }],
    [50_000, 10, { time: 20, iso: 2000 }],
    // ... and in the end the ISO goes up again, to what there is.
    [90_000, 10, { time: 30, iso: 3000 }],
    [900_000, 10, { time: 30, iso: 5333 }],
    // In daylight the lowest useful ISO is still too much.
    [150, 10, { time: 3, iso: 50 }],
  ])('gives %d at most %d ms', (product, maxTime, expected) => {
    expect(planExposure(product, maxTime, limits)).toEqual(expected);
  });

  it('stays inside what the camera can do', () => {
    const narrow = {
      time: { min: 0.1, max: 8 },
      iso: { min: 100, max: 800 },
    };
    expect(planExposure(50_000, 10, narrow)).toEqual({ time: 8, iso: 800 });
    expect(planExposure(50, 10, narrow)).toEqual({ time: 0.5, iso: 100 });
  });

  it('does not switch back and forth between two times', () => {
    const long = planExposure(26_000, 10, limits);
    expect(long.time).toBe(20);
    expect(planExposure(22_000, 10, limits, long).time).toBe(20);
    expect(planExposure(15_000, 10, limits, long).time).toBe(10);
  });
});

it('guesses a first exposure from the time the browser tells', () => {
  const guess = (told?: number): number =>
    productOf(planExposure(guessProduct(told), 10, limits));
  // Measured under the lamp: 9100.
  expect(guess(8.3) / 9100).toBeGreaterThan(1 / 1.4);
  expect(guess(1.5)).toBeLessThan(1000);
  expect(guess(33)).toBeGreaterThan(guess(8.3));
  // Nonsense counts as nothing.
  expect(guess(0)).toBe(guess());
  expect(guess(50_000)).toBe(guess());
});
