import type { Point } from '@stillscan/core';
import { decodeHeatmaps, findBlob, type DecodeOptions } from './decode';

const SIZE = 64;

interface Bump extends Point {
  readonly peak?: number;
  readonly spread?: number;
}

/** Heatmaps with round hills, one list per corner. */
const draw = (corners: readonly (readonly Bump[])[]) => {
  const data = new Float32Array(corners.length * SIZE * SIZE);
  corners.forEach((bumps, corner) =>
    bumps.forEach(({ x, y, peak = 0.9, spread = 2 }) => {
      for (let i = 0; i < SIZE * SIZE; i++) {
        const dx = (i % SIZE) + 0.5 - x;
        const dy = Math.floor(i / SIZE) + 0.5 - y;
        const value = peak * Math.exp(-(dx ** 2 + dy ** 2) / 2 / spread ** 2);
        const at = corner * SIZE * SIZE + i;
        data[at] = Math.max(data[at], value);
      }
    }),
  );
  return { data, width: SIZE, height: SIZE };
};

describe('findBlob', () => {
  it('finds the centre far more precisely than a pixel', () => {
    const blob = findBlob(draw([[{ x: 20.3, y: 41.8 }]]), 0, 0.3);
    expect(blob?.centre.x).toBeCloseTo(20.3, 1);
    expect(blob?.centre.y).toBeCloseTo(41.8, 1);
    expect(blob?.peak).toBeGreaterThan(0.85);
  });

  it('takes the largest area, not the highest or first one', () => {
    const maps = draw([
      [
        { x: 10, y: 10, peak: 1, spread: 1 },
        { x: 40, y: 40, peak: 0.7, spread: 4 },
      ],
    ]);
    const blob = findBlob(maps, 0, 0.3);
    expect(blob?.centre.x).toBeCloseTo(40, 1);
    expect(blob?.peak).toBeCloseTo(0.7, 1);
  });

  it('stays inside its own map and copes with the border', () => {
    const maps = draw([[], [{ x: 0.5, y: 63.5 }], []]);
    const area = SIZE * SIZE;
    expect(findBlob(maps, 0, 0.3)).toBeUndefined();
    expect(findBlob(maps, 2 * area, 0.3)).toBeUndefined();
    const blob = findBlob(maps, area, 0.3);
    expect(blob?.centre.x).toBeLessThan(2.5);
    expect(blob?.centre.y).toBeGreaterThan(61.5);
  });

  it('sees nothing in broken numbers', () => {
    const data = new Float32Array(16).fill(NaN);
    expect(findBlob({ data, width: 4, height: 4 }, 0, 0.3)).toBeUndefined();
  });
});

describe('decodeHeatmaps', () => {
  const options: DecodeOptions = {
    threshold: 0.3,
    frame: { width: 640, height: 1280 },
    input: { width: 128, height: 128, resize: 'stretch' },
  };
  const page = [
    [{ x: 16, y: 8 }],
    [{ x: 48, y: 8 }],
    [{ x: 48, y: 56 }],
    [{ x: 16, y: 56 }],
  ];

  it('maps back to frame pixels after stretching', () => {
    const detection = decodeHeatmaps(draw(page), options);
    expect(detection.found && detection.confidence).toBeCloseTo(0.87, 1);
    if (!detection.found) {
      return;
    }
    expect(detection.quad.topLeft.x).toBeCloseTo(160, 0);
    expect(detection.quad.topLeft.y).toBeCloseTo(160, 0);
    expect(detection.quad.bottomRight.x).toBeCloseTo(480, 0);
    expect(detection.quad.bottomRight.y).toBeCloseTo(1120, 0);
  });

  it('maps back to frame pixels after letterboxing', () => {
    const detection = decodeHeatmaps(
      draw([
        [{ x: 24, y: 8 }],
        [{ x: 40, y: 8 }],
        [{ x: 40, y: 56 }],
        [{ x: 24, y: 56 }],
      ]),
      { ...options, input: { ...options.input, resize: 'letterbox' } },
    );
    // The frame covers the middle half of the input.
    expect(detection.found && detection.quad.topLeft.x).toBeCloseTo(160, 0);
    expect(detection.found && detection.quad.topLeft.y).toBeCloseTo(160, 0);
  });

  it('is as confident as the weakest corner', () => {
    const maps = draw([[{ x: 16, y: 8, peak: 0.5 }], ...page.slice(1)]);
    const detection = decodeHeatmaps(maps, options);
    expect(detection.found && detection.confidence).toBeCloseTo(0.49, 1);
  });

  it('names corners by the image when the model names them by the text', () => {
    const upsideDown = [page[2], page[3], page[0], page[1]];
    const detection = decodeHeatmaps(draw(upsideDown), options);
    expect(detection.found && detection.quad.topLeft.x).toBeCloseTo(160, 0);
  });

  it.each([
    ['a missing corner', [page[0], [], page[2], page[3]]],
    ['crossing corners', [page[0], page[2], page[1], page[3]]],
    ['two corners in one place', [page[0], page[0], page[2], page[3]]],
    ['a weak corner', [[{ x: 16, y: 8, peak: 0.29 }], ...page.slice(1)]],
  ])('finds nothing with %s', (_, corners) => {
    expect(decodeHeatmaps(draw(corners), options)).toEqual({ found: false });
  });

  it('believes a model that says there is no page', () => {
    const decode = (value: number) =>
      decodeHeatmaps(draw(page), {
        ...options,
        presence: { value, threshold: 0.5 },
      });
    expect(decode(0.4)).toEqual({ found: false });
    expect(decode(NaN)).toEqual({ found: false });
    expect(decode(0.6)).toMatchObject({ found: true, confidence: 0.6 });
  });
});
