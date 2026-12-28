import type { Point, Size } from './geometry';
import {
  estimateAspectRatio,
  pageOutputSize,
  snapAspectRatio,
  type AspectRatioEstimate,
} from './page-size';
import { mapQuad, quadFromPoints, quadFromSize, type Quad } from './quad';

const image: Size = { width: 2160, height: 3840 };
const focal = 0.95 * image.height;

/** Photographs a flat page (mm) with a pinhole camera. Angles in degrees. */
const photograph = (
  page: Size,
  tilts: { readonly x: number; readonly y: number; readonly turn?: number },
  centre: Point = { x: 0, y: 0 },
  distance = 420,
): Quad => {
  const rad = (degrees = 0): number => (degrees * Math.PI) / 180;
  const [a, b, c] = [rad(tilts.x), rad(tilts.y), rad(tilts.turn)];
  return mapQuad(quadFromSize(page), (point) => {
    const [px, py] = [point.x - page.width / 2, point.y - page.height / 2];
    const x1 = px * Math.cos(c) - py * Math.sin(c);
    const y1 = px * Math.sin(c) + py * Math.cos(c);
    const y2 = y1 * Math.cos(a);
    const z2 = y1 * Math.sin(a);
    const x3 = x1 * Math.cos(b) + z2 * Math.sin(b);
    const z3 = z2 * Math.cos(b) - x1 * Math.sin(b) + distance;
    return {
      x: image.width / 2 + (focal * (x3 + centre.x)) / z3,
      y: image.height / 2 + (focal * (y2 + centre.y)) / z3,
    };
  });
};

const estimate = (quad: Quad, focalLength?: number): AspectRatioEstimate => {
  const result = estimateAspectRatio({
    quad,
    imageSize: image,
    ...(focalLength !== undefined && { focalLength }),
  });
  if (!result.success) {
    throw new Error(result.error.detail);
  }
  return result.value;
};

const a4: Size = { width: 210, height: 297 };

describe('estimateAspectRatio', () => {
  it('is exact with a known focal length', () => {
    const quad = photograph(a4, { x: 35, y: -20, turn: 12 }, { x: 15, y: 30 });
    const result = estimate(quad, focal);
    expect(result.aspectRatio).toBeCloseTo(210 / 297, 6);
    expect(result.focalLengthSource).toBe('known');
  });

  it('finds the focal length itself when the page is tilted both ways', () => {
    const quad = photograph(a4, { x: 30, y: 25, turn: 5 });
    const result = estimate(quad);
    expect(result.focalLengthSource).toBe('estimated');
    expect(result.focalLength / focal).toBeCloseTo(1, 4);
    expect(result.aspectRatio).toBeCloseTo(210 / 297, 5);
  });

  it('gets close enough to snap when tilted over one axis with an unknown lens', () => {
    const quad = photograph(a4, { x: 25, y: 0 });
    const result = estimate(quad);
    expect(result.focalLengthSource).toBe('assumed');
    expect(Math.abs(result.aspectRatio / (210 / 297) - 1)).toBeLessThan(0.04);
    expect(snapAspectRatio(result.aspectRatio).format).toBe('a-series');
  });

  it('is exact from straight above, whatever the lens', () => {
    const receipt = { width: 80, height: 260 };
    const result = estimate(photograph(receipt, { x: 0, y: 0 }));
    expect(result.aspectRatio).toBeCloseTo(80 / 260, 6);
  });

  it('survives corners that are a few pixels off', () => {
    const angles = [0, 5, 10, 15, 20, 25, 30];
    const errors = angles.flatMap((x) =>
      angles.map((y) => {
        let sign = 1;
        const quad = mapQuad(photograph(a4, { x, y, turn: 3 }), (point) => {
          sign = -sign;
          return { x: point.x + 3 * sign, y: point.y - 3 };
        });
        return Math.abs(estimate(quad).aspectRatio / (210 / 297) - 1);
      }),
    );
    expect(Math.max(...errors)).toBeLessThan(0.04);
  });

  it('fails for impossible corners', () => {
    const crossing = quadFromPoints([
      { x: 0, y: 0 },
      { x: 9, y: 0 },
      { x: 0, y: 9 },
      { x: 9, y: 9 },
    ]);
    expect(
      estimateAspectRatio({ quad: crossing, imageSize: image }),
    ).toMatchObject({ success: false, error: { code: 'invalid-corners' } });
  });
});

describe('snapAspectRatio', () => {
  it('snaps upright and sideways pages', () => {
    expect(snapAspectRatio(0.72)).toEqual({
      aspectRatio: 1 / Math.SQRT2,
      format: 'a-series',
    });
    expect(snapAspectRatio(1.4)).toEqual({
      aspectRatio: Math.SQRT2,
      format: 'a-series',
    });
    expect(snapAspectRatio(8.6 / 11)).toEqual({
      aspectRatio: 8.5 / 11,
      format: 'letter',
    });
  });

  it('keeps other proportions', () => {
    expect(snapAspectRatio(0.3)).toEqual({
      aspectRatio: 0.3,
      format: 'custom',
    });
    expect(snapAspectRatio(1).format).toBe('custom');
  });
});

describe('pageOutputSize', () => {
  it('keeps the resolution of the longest side at the true proportions', () => {
    const quad = quadFromPoints([
      { x: 100, y: 0 },
      { x: 900, y: 0 },
      { x: 1000, y: 700 },
      { x: 0, y: 700 },
    ]);
    expect(pageOutputSize(quad, 0.5)).toEqual({ width: 1000, height: 2000 });
    expect(pageOutputSize(quad, 2)).toEqual({ width: 1414, height: 707 });
  });
});
