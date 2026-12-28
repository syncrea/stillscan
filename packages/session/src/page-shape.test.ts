import { quadFromPoints, type Quad } from '@stillscan/core';
import {
  cornerMovement,
  pageAreaShare,
  pageEdgeDistance,
  pageTilt,
} from './page-shape';

const PICTURE = { width: 2160, height: 3840 };

/** An A4 page (in metres) seen by a camera with the assumed lens. */
const photograph = (
  tiltDegrees: number,
  { turn = 0, x = 0, distance = 0.45 } = {},
): Quad => {
  const tilt = (tiltDegrees * Math.PI) / 180;
  const focal = 0.8 * PICTURE.height;
  const corner = (px: number, py: number) => {
    const [tx, ty] = [
      px * Math.cos(turn) - py * Math.sin(turn),
      px * Math.sin(turn) + py * Math.cos(turn),
    ];
    const depth = distance + ty * Math.sin(tilt);
    return {
      x: PICTURE.width / 2 + (focal * (tx + x)) / depth,
      y: PICTURE.height / 2 + (focal * ty * Math.cos(tilt)) / depth,
    };
  };
  return quadFromPoints([
    corner(-0.105, -0.1485),
    corner(0.105, -0.1485),
    corner(0.105, 0.1485),
    corner(-0.105, 0.1485),
  ]);
};

describe('page shape', () => {
  it.each([0, 10, 30, 45])('measures a tilt of %d degrees', (tilt) => {
    expect(pageTilt(photograph(tilt), PICTURE)).toBeCloseTo(tilt, 4);
    expect(pageTilt(photograph(tilt, { turn: 0.6 }), PICTURE)).toBeCloseTo(
      tilt,
      4,
    );
  });

  it('does not take a page at the side for tilted', () => {
    expect(pageTilt(photograph(0, { x: 0.05 }), PICTURE)).toBeCloseTo(0, 4);
  });

  it('measures size and distance to the edge', () => {
    const quad = quadFromPoints([
      { x: 216, y: 384 },
      { x: 2160 - 216, y: 384 },
      { x: 2160 - 216, y: 3840 - 384 },
      { x: 216, y: 3840 - 384 },
    ]);
    expect(pageAreaShare(quad, PICTURE)).toBeCloseTo(0.64);
    expect(pageEdgeDistance(quad, PICTURE)).toBeCloseTo(0.1);
    expect(
      pageEdgeDistance({ ...quad, topLeft: { x: -21.6, y: 384 } }, PICTURE),
    ).toBeCloseTo(-0.01);
  });

  it('measures movement relative to the page, whatever the corners are called', () => {
    const at = (x: number, size: number): Quad =>
      quadFromPoints([
        { x, y: 0 },
        { x: x + size, y: 0 },
        { x: x + size, y: size },
        { x, y: size },
      ]);
    expect(cornerMovement(at(0, 1000), at(30, 1000))).toBeCloseTo(0.03);
    expect(cornerMovement(at(0, 100), at(3, 100))).toBeCloseTo(0.03);
    const { topLeft, topRight, bottomRight, bottomLeft } = at(0, 100);
    expect(
      cornerMovement(
        at(0, 100),
        quadFromPoints([topRight, bottomRight, bottomLeft, topLeft]),
      ),
    ).toBe(0);
  });
});
