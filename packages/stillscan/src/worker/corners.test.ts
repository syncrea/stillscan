import { mapQuad, type Quad } from '@stillscan/core';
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

  it('notices a single corner that is only a little off', () => {
    const wrong = { ...moved, bottomRight: { x: 864, y: 1225 } };
    expect(chooseCorners(wrong, expected).bottomRight.y).toBeCloseTo(1185);
  });

  it('trusts the new corners when the phone was turned', () => {
    // By 3 degrees around the top left: every corner moves differently.
    const [cos, sin] = [Math.cos(0.052), Math.sin(0.052)];
    const turned = mapQuad(expected, ({ x, y }) => ({
      x: 50 + (x - 50) * cos - (y - 60) * sin,
      y: 60 + (x - 50) * sin + (y - 60) * cos,
    }));
    expect(chooseCorners(turned, expected)).toBe(turned);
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
