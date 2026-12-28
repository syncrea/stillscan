import {
  applyHomography,
  composeHomographies,
  homographyBetweenQuads,
  homographyFromPairs,
  invertHomography,
  scaling,
  translation,
  type Homography,
} from './homography';
import { quadFromPoints, quadFromSize, quadToPoints } from './quad';

const perspective: Homography = [
  1.1, 0.05, 300, -0.04, 0.95, 120, 1e-4, 5e-5, 1,
];
const grid = [0, 700, 1900, 3800].flatMap((x) =>
  [0, 900, 2100].map((y) => ({ x, y })),
);

const expectSameMapping = (actual: Homography, expected: Homography): void => {
  for (const point of grid) {
    const a = applyHomography(actual, point);
    const b = applyHomography(expected, point);
    expect(a.x).toBeCloseTo(b.x, 6);
    expect(a.y).toBeCloseTo(b.y, 6);
  }
};

describe('homographies', () => {
  it('maps the corners of one quad to the other', () => {
    const page = quadFromSize({ width: 210, height: 297 });
    const seen = quadFromPoints([
      { x: 800, y: 300 },
      { x: 2900, y: 420 },
      { x: 3100, y: 2000 },
      { x: 600, y: 1900 },
    ]);
    const h = homographyBetweenQuads(page, seen) as Homography;
    quadToPoints(page).forEach((point, i) => {
      const mapped = applyHomography(h, point);
      expect(mapped.x).toBeCloseTo(quadToPoints(seen)[i].x, 8);
      expect(mapped.y).toBeCloseTo(quadToPoints(seen)[i].y, 8);
    });
  });

  it('recovers a known mapping from four and from many pairs', () => {
    const pairs = grid.map((from) => ({
      from,
      to: applyHomography(perspective, from),
    }));
    const four = [pairs[0], pairs[2], pairs[9], pairs[11]];
    expectSameMapping(homographyFromPairs(four) as Homography, perspective);
    expectSameMapping(homographyFromPairs(pairs) as Homography, perspective);
  });

  it('averages out noise with more pairs', () => {
    const pairs = grid.map((from, i) => {
      const to = applyHomography(perspective, from);
      const error = i % 2 === 0 ? 0.5 : -0.5;
      return { from, to: { x: to.x + error, y: to.y - error } };
    });
    const h = homographyFromPairs(pairs) as Homography;
    const middle = { x: 1900, y: 1000 };
    const expected = applyHomography(perspective, middle);
    expect(applyHomography(h, middle).x).toBeCloseTo(expected.x, 0);
    expect(applyHomography(h, middle).y).toBeCloseTo(expected.y, 0);
  });

  it('composes in reading order', () => {
    const moveThenScale = composeHomographies(translation(10, 0), scaling(2));
    expect(applyHomography(moveThenScale, { x: 1, y: 1 })).toEqual({
      x: 22,
      y: 2,
    });
  });

  it('inverts', () => {
    const inverse = invertHomography(perspective) as Homography;
    expectSameMapping(
      composeHomographies(perspective, inverse),
      translation(0, 0),
    );
  });

  it('refuses what has no unique answer', () => {
    const onALine = [0, 1, 2, 3].map((x) => ({
      from: { x, y: x },
      to: { x, y: x * x },
    }));
    const threeInLine = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 1, y: 5 },
    ].map((from, i) => ({ from, to: { x: i % 2, y: i > 1 ? 1 : 0 } }));
    expect(homographyFromPairs(onALine)).toBeUndefined();
    expect(homographyFromPairs(threeInLine)).toBeUndefined();
    expect(homographyFromPairs(onALine.slice(0, 3))).toBeUndefined();
    expect(invertHomography([1, 2, 0, 2, 4, 0, 0, 0, 1])).toBeUndefined();
  });
});
