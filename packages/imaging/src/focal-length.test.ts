import { mapQuad } from '@stillscan/core';
import { createBurst, createRandom } from '@stillscan/testing';
import {
  MIN_FOCAL_LENGTH_CONFIDENCE,
  estimateFocalLength,
  type FocalLengthEstimate,
  type PageView,
} from './focal-length';
import { measureProportions } from './proportions';

const imageSize = { width: 2160, height: 3840 };
const a4 = { width: 210, height: 297 };
const blank = {
  size: a4,
  image: {
    format: 'rgba8',
    width: 1,
    height: 1,
    data: new Uint8ClampedArray(4),
  },
} as const;

/** What a detector would see of A4, with corners that are off by a normal error. */
const view = (
  x: number,
  y: number,
  seed: number,
  noise = 3,
  focalLength = 0.95,
): PageView => {
  const { quad } = createBurst({
    seed,
    imageSize,
    page: blank,
    tilt: { x, y },
    turn: 3,
    frameCount: 1,
    coverage: 0.7,
    focalLength,
  }).truth[0];
  const random = createRandom(seed + 500);
  if (!quad) {
    throw new Error('no page');
  }
  return {
    imageSize,
    quad: mapQuad(quad, (p) => ({
      x: p.x + noise * random.normal(),
      y: p.y + noise * random.normal(),
    })),
  };
};

const estimate = (
  views: readonly PageView[],
): FocalLengthEstimate | undefined => estimateFocalLength({ views, imageSize });

const errorOf = (found?: FocalLengthEstimate, truth = 0.95): number =>
  Math.abs((found?.focalLength ?? 0) / (truth * imageSize.height) - 1);

const TILTS = [
  [22, 14],
  [18, -16],
  [-20, 17],
  [25, 20],
  [15, 22],
  [-16, -18],
] as const;

describe('estimateFocalLength', () => {
  it('is exact without noise', () => {
    const found = estimate([view(25, 20, 1, 0)]);
    expect(errorOf(found)).toBeLessThan(1e-3);
  });

  it.each([0.7, 0.95, 1.2])(
    'finds a lens of %d from several noisy views',
    (focal) => {
      const errors = [1, 2, 3, 4].map((round) => {
        const found = estimate(
          TILTS.map(([x, y], i) => view(x, y, round * 10 + i, 3, focal)),
        );
        expect(found?.confidence).toBeGreaterThan(MIN_FOCAL_LENGTH_CONFIDENCE);
        return errorOf(found, focal);
      });
      expect(Math.max(...errors)).toBeLessThan(0.08);
    },
  );

  it('does not claim to know the lens from views tilted over one axis or none', () => {
    const views = [0, 10, 20, 30].map((x, i) => ({
      ...view(x, 0, i),
      quad: view(x, 0, i, 2).quad,
    }));
    expect(estimate(views)?.confidence ?? 0).toBeLessThan(
      MIN_FOCAL_LENGTH_CONFIDENCE,
    );
    expect(estimate([])).toBeUndefined();
  });

  it('does not get more certain from the same view again', () => {
    const once = estimate([view(20, 15, 1)]);
    const often = estimate(Array.from({ length: 20 }, () => view(20, 15, 1)));
    expect(often?.confidence).toBeCloseTo(once?.confidence ?? 0, 5);
  });

  it('survives a wrong detection', () => {
    const wrong = view(25, 20, 9);
    const views = [
      ...TILTS.map(([x, y], i) => view(x, y, i)),
      {
        imageSize,
        quad: {
          ...wrong.quad,
          topLeft: { x: wrong.quad.topLeft.x + 300, y: wrong.quad.topLeft.y },
        },
      },
    ];
    expect(errorOf(estimate(views))).toBeLessThan(0.08);
  });

  it('takes views of different sizes', () => {
    const small = (v: PageView): PageView => ({
      imageSize: { width: 540, height: 960 },
      quad: mapQuad(v.quad, ({ x, y }) => ({ x: x / 4, y: y / 4 })),
    });
    const views = TILTS.map(([x, y], i) => view(x, y, i));
    expect(estimate(views.map(small))?.focalLength).toBeCloseTo(
      estimate(views)?.focalLength ?? 0,
      0,
    );
  });
});

describe('measureProportions', () => {
  it('snaps a steep one-axis tilt correctly once the lens is known', () => {
    const lens = estimate(TILTS.map(([x, y], i) => view(x, y, i)));
    const focalLength = lens?.focalLength ?? 0;
    for (const tilt of [-40, -35, 30, 35, 40]) {
      const steep = view(tilt, 0, 77, 1.5);
      expect(measureProportions({ ...steep, focalLength })).toMatchObject({
        value: { format: 'a-series' },
      });
    }
  });

  it('never takes A4 for Letter without knowing the lens', () => {
    for (let tilt = -40; tilt <= 40; tilt += 5) {
      const result = measureProportions(view(tilt, 0, 5, 1));
      expect(result.success && result.value.format).not.toBe('letter');
      expect(
        Math.abs(
          (result.success ? result.value.aspectRatio : 0) * Math.SQRT2 - 1,
        ),
      ).toBeLessThan(0.08);
    }
  });

  it('still snaps a page that is hardly tilted', () => {
    expect(measureProportions(view(5, 3, 2))).toMatchObject({
      value: { format: 'a-series' },
    });
  });
});
