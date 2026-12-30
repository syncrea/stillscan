import type { CaptureOrigin } from '@stillscan/core';
import {
  forgetPace,
  isMergingSlow,
  isSlowPhone,
  measureMerging,
  measurePace,
} from './phone-pace';

describe('measurePace', () => {
  beforeEach(forgetPace);

  it('calls a Galaxy S22 slow, once, and keeps to it', () => {
    const told = [463, 329, 590, 550, 322, 420].map(measurePace);
    expect(told).toEqual([false, false, false, false, true, false]);
    [100, 100, 100, 100, 100].forEach(measurePace);
    expect(isSlowPhone()).toBe(true);
  });

  it('never calls a Pixel 10 Pro XL slow, also while it is busy', () => {
    [138, 106, 301, 231, 195, 284, 270, 900, 241, 141, 1200, 212].forEach(
      measurePace,
    );
    expect(isSlowPhone()).toBe(false);
  });
});

describe('measureMerging', () => {
  beforeEach(forgetPace);
  const merges = (...durations: readonly number[]) =>
    durations.map((duration) => ({ step: 'merge' as const, duration }));
  const single = (reason: 'too-few-sharp' | 'low-noise'): CaptureOrigin => ({
    strategy: 'sharpest',
    frameCount: 1,
    stopReason: 'time-up',
    reason,
  });

  it('notices on a Galaxy S22 that no stack came about in time, once', () => {
    expect(measureMerging(single('too-few-sharp'), merges(1006))).toBe(true);
    expect(measureMerging(single('too-few-sharp'), merges(770))).toBe(false);
    expect(isMergingSlow()).toBe(true);
    expect(isSlowPhone()).toBe(false);
  });

  it('changes nothing where stacks come about or nothing was merged', () => {
    const stack: CaptureOrigin = {
      strategy: 'stacked',
      frameCount: 5,
      stopReason: 'time-up',
      noise: 0.002,
    };
    // A Pixel 10 Pro XL that was made to merge.
    measureMerging(stack, merges(763, 717, 914, 605, 333));
    measureMerging(single('low-noise'), []);
    measureMerging(single('too-few-sharp'), merges(200));
    expect(isMergingSlow()).toBe(false);
  });
});
