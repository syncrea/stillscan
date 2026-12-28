import type { Point } from './geometry';
import {
  cornerMovement,
  orderCorners,
  quadArea,
  quadBounds,
  quadFromPoints,
  quadFromSize,
  quadIoU,
  validateQuad,
  type Quad,
  type QuadPoints,
} from './quad';

const p = (x: number, y: number): Point => ({ x, y });
const square = quadFromSize({ width: 100, height: 100 });

describe('validateQuad', () => {
  it('accepts a tilted page', () => {
    const quad = quadFromPoints([p(20, 10), p(90, 0), p(100, 80), p(0, 100)]);
    expect(validateQuad(quad)).toEqual({ success: true, value: quad });
  });

  it.each<[string, QuadPoints, string]>([
    ['crossing', [p(0, 0), p(100, 0), p(0, 100), p(100, 100)], 'sides cross'],
    [
      'collinear',
      [p(0, 0), p(50, 50), p(100, 100), p(0, 100)],
      'three corners on one line',
    ],
    [
      'all on one line',
      [p(0, 0), p(1, 0), p(2, 0), p(3, 0)],
      'three corners on one line',
    ],
    [
      'coinciding',
      [p(5, 5), p(5, 5), p(5, 5), p(5, 5)],
      'three corners on one line',
    ],
    ['dented', [p(0, 0), p(100, 0), p(30, 30), p(0, 100)], 'dented'],
    [
      'mirrored',
      [p(100, 0), p(0, 0), p(0, 100), p(100, 100)],
      'counter-clockwise',
    ],
    ['not finite', [p(NaN, 0), p(1, 0), p(1, 1), p(0, 1)], 'not finite'],
  ])('rejects %s corners', (_, points, detail) => {
    expect(validateQuad(quadFromPoints(points))).toEqual({
      success: false,
      error: { code: 'invalid-corners', detail },
    });
  });

  it('judges the shape, not the size', () => {
    const tiny = quadFromSize({ width: 0.01, height: 0.01 });
    expect(validateQuad(tiny).success).toBe(true);
  });
});

describe('orderCorners', () => {
  it('names shuffled corners by their position', () => {
    const quad = quadFromPoints([p(20, 10), p(90, 0), p(100, 80), p(0, 100)]);
    expect(
      orderCorners([
        quad.bottomLeft,
        quad.topRight,
        quad.topLeft,
        quad.bottomRight,
      ]),
    ).toEqual(quad);
  });
});

describe('area, bounds and IoU', () => {
  it('measures a quad', () => {
    const quad = quadFromPoints([p(10, 0), p(30, 0), p(40, 10), p(0, 10)]);
    expect(quadArea(quad)).toBeCloseTo(300);
    expect(quadBounds(quad)).toEqual({ x: 0, y: 0, width: 40, height: 10 });
  });

  it('gives 1 for the same quad and 0 for separate ones', () => {
    const away = quadFromPoints([
      p(200, 0),
      p(300, 0),
      p(300, 100),
      p(200, 100),
    ]);
    expect(quadIoU(square, square)).toBeCloseTo(1);
    expect(quadIoU(square, away)).toBe(0);
  });

  it('matches known overlaps', () => {
    const half = quadFromPoints([p(50, 0), p(150, 0), p(150, 100), p(50, 100)]);
    expect(quadIoU(square, half)).toBeCloseTo(1 / 3);
    const diamond = quadFromPoints([
      p(50, 0),
      p(100, 50),
      p(50, 100),
      p(0, 50),
    ]);
    expect(quadIoU(square, diamond)).toBeCloseTo(0.5);
    expect(quadIoU(diamond, square)).toBeCloseTo(0.5);
  });

  it('gives 0 for an invalid quad', () => {
    const crossing = quadFromPoints([p(0, 0), p(9, 0), p(0, 9), p(9, 9)]);
    expect(quadIoU(square, crossing)).toBe(0);
  });
});

describe('cornerMovement', () => {
  it('is relative to the page, whatever the corners are called', () => {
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
