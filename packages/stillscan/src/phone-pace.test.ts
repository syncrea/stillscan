import { forgetPace, isSlowPhone, measurePace } from './phone-pace';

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
