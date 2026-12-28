import { describe, expect, it } from 'vitest';

import {
  project,
  sheetToQuad,
  toMatrix3d,
  type Point,
  type Quad,
} from './perspective';

const SHEET = { width: 420, height: 594 };
const HELD_AT_AN_ANGLE: Quad = [
  { x: 92, y: 96 },
  { x: 452, y: 54 },
  { x: 520, y: 560 },
  { x: 60, y: 604 },
];

const expectPoint = (actual: Point, expected: Point): void => {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
};

describe('sheetToQuad', () => {
  it('puts every corner of the sheet onto its target', () => {
    const homography = sheetToQuad(SHEET, HELD_AT_AN_ANGLE);
    const corners: Quad = [
      { x: 0, y: 0 },
      { x: 420, y: 0 },
      { x: 420, y: 594 },
      { x: 0, y: 594 },
    ];
    corners.forEach((corner, index) => {
      expectPoint(project(homography, corner), HELD_AT_AN_ANGLE[index]);
    });
  });

  it('keeps the crossing of the diagonals, unlike a plain stretch', () => {
    const trapezoid: Quad = [
      { x: 100, y: 0 },
      { x: 200, y: 0 },
      { x: 300, y: 300 },
      { x: 0, y: 300 },
    ];
    const centre = project(sheetToQuad(SHEET, trapezoid), { x: 210, y: 297 });
    expectPoint(centre, { x: 150, y: 75 });
  });

  it('refuses corners that lie on one line', () => {
    const line: Quad = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
      { x: 30, y: 0 },
    ];
    expect(() => sheetToQuad(SHEET, line)).toThrow('quadrilateral');
  });
});

describe('toMatrix3d', () => {
  it('writes a pure move in CSS column order', () => {
    const moved: Quad = [
      { x: 10, y: 20 },
      { x: 430, y: 20 },
      { x: 430, y: 614 },
      { x: 10, y: 614 },
    ];
    expect(toMatrix3d(sheetToQuad(SHEET, moved))).toBe(
      'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 20, 0, 1)',
    );
  });
});
