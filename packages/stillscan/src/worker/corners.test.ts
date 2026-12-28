import type { Quad } from '@stillscan/core';
import { chooseCorners } from './corners';

const expected: Quad = {
  topLeft: { x: 50, y: 60 },
  topRight: { x: 850, y: 60 },
  bottomRight: { x: 850, y: 1190 },
  bottomLeft: { x: 50, y: 1190 },
};
const moved: Quad = {
  topLeft: { x: 62, y: 55 },
  topRight: { x: 862, y: 55 },
  bottomRight: { x: 862, y: 1185 },
  bottomLeft: { x: 62, y: 1185 },
};

describe('chooseCorners', () => {
  it('trusts the new corners when the hand only moved', () => {
    expect(chooseCorners(moved, expected)).toBe(moved);
  });

  it('puts a single wrong corner back, moved like the others', () => {
    // As seen with the real model. The outlines still overlap by more than 80 %.
    const wrong = { ...moved, bottomRight: { x: 858, y: 926 } };
    const chosen = chooseCorners(wrong, expected);
    expect(chosen.topLeft).toEqual(moved.topLeft);
    expect(chosen.bottomRight.x).toBeCloseTo(862);
    expect(chosen.bottomRight.y).toBeCloseTo(1185);
  });

  it('keeps the old corners when several are out of place', () => {
    const wrong = {
      ...moved,
      topLeft: { x: 62, y: 300 },
      topRight: { x: 862, y: 300 },
    };
    expect(chooseCorners(wrong, expected)).toBe(expected);
  });
});
