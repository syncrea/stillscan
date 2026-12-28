import {
  correctExposure,
  exposureFor,
  findChange,
  flicker,
  hasFollowed,
  isSteady,
  judge,
  readLimits,
  stripes,
  type ExposureLimits,
  type LightSample,
} from './exposure-rules';

const phone = {
  exposureMode: ['continuous', 'manual'],
  exposureTime: { min: 0.26, max: 160000, step: 1 },
  iso: { min: 21, max: 5333, step: 1 },
  exposureCompensation: { min: -4, max: 4, step: 1 / 6 },
};
const limits = readLimits(phone) as ExposureLimits;

const samples = (...lights: readonly number[]): readonly LightSample[] =>
  lights.map((light, i) => ({ light, at: i * 33, presented: i }));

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

describe('the ISO for an exposure time', () => {
  it('keeps the product, inside the limits', () => {
    const known = { time: 10, iso: 400 };
    expect(exposureFor(2.5, known, limits)).toEqual({
      time: 2.5,
      iso: 1600,
      isLimited: false,
    });
    expect(exposureFor(0.5, known, limits)).toMatchObject({
      iso: 5333,
      isLimited: true,
    });
  });

  it('is found from the measured light', () => {
    // A camera that turns white at 1.5 times the wanted light.
    const wanted = 3000;
    let exposure = { time: 10, iso: 5000 };
    for (let i = 0; i < 6; i++) {
      const ratio = Math.min((exposure.time * exposure.iso) / wanted, 1.5);
      if (Math.abs(ratio - 1) < 0.12) {
        break;
      }
      exposure = correctExposure(exposure, ratio, limits);
    }
    expect(exposure.time).toBe(10);
    expect((exposure.time * exposure.iso) / wanted).toBeCloseTo(1, 0);
  });

  it('changes the time only when the ISO is at its limit', () => {
    expect(correctExposure({ time: 10, iso: 42 }, 8, limits)).toEqual({
      time: 2.5,
      iso: 21,
    });
  });
});

describe('findChange', () => {
  it('counts to the first picture that stays new', () => {
    const [start, ...later] = samples(
      0.5,
      0.5,
      0.5,
      0.4,
      0.13,
      0.12,
      0.12,
      0.12,
    );
    expect(findChange(start, later)).toEqual({ milliseconds: 132, frames: 4 });
  });

  it('sees nothing in a picture that stays as it was', () => {
    const [start, ...later] = samples(0.5, 0.51, 0.5, 0.49, 0.5, 0.5);
    expect(findChange(start, later)).toBeUndefined();
  });
});

it('tells a steady picture from one that still changes', () => {
  expect(isSteady(samples(0.9, 0.5, 0.5, 0.51, 0.5))).toBe(true);
  expect(isSteady(samples(0.5, 0.4, 0.3, 0.2))).toBe(false);
  expect(isSteady(samples(0.5, 0.5))).toBe(false);
});

it('accepts a change that a tone curve bends, and no smaller one', () => {
  expect(hasFollowed(0.4, 0.25)).toBe(true);
  expect(hasFollowed(1.02, 0.25)).toBe(false);
  expect(hasFollowed(1.3, 0.25)).toBe(false);
  expect(hasFollowed(2.5, 4)).toBe(true);
});

describe('stripes', () => {
  // A 100 Hz lamp at 30 frames per second moves on by a third of a turn.
  const profile = (height: number, frame: number, isPrinted: boolean) =>
    Array.from(
      { length: 60 },
      (_, i) =>
        (isPrinted && i % 7 === 0 ? 0.2 : 0.6) *
        (1 + height * Math.sin(2 * Math.PI * (i / 30 + frame / 3))),
    );
  const frames = (height: number): readonly (readonly number[])[] =>
    [0, 1, 2, 3, 4].map((frame) => profile(height, frame, true));

  it('finds their height, whatever is printed on the page', () => {
    expect(stripes(frames(0))).toBeCloseTo(0, 5);
    const found = stripes(frames(0.1)) ?? 0;
    expect(found).toBeGreaterThan(0.08);
    expect(found).toBeLessThan(0.15);
  });

  it('ignores a change of the whole picture', () => {
    const [first] = frames(0);
    expect(stripes([first, first.map((light) => light * 0.7)])).toBeCloseTo(0);
    expect(stripes([first])).toBeUndefined();
    expect(flicker([1, 1.2, 0.8])).toBeCloseTo(0.163, 3);
  });
});

it('ends with a plain verdict', () => {
  const none = {
    way: 'together',
    followsTime: false,
    followsIso: false,
  } as const;
  const works = {
    way: 'one by one',
    followsTime: true,
    followsIso: true,
  } as const;
  expect(judge([none, works])).toMatchObject({ verdict: 'works' });
  expect(judge([none, works]).text).toContain('one by one');
  expect(judge([none])).toMatchObject({ verdict: 'has no effect' });
  expect(judge([{ ...none, followsTime: true }]).text).toContain('not the ISO');
});
