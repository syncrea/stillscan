import {
  applyHomography,
  distance,
  homographyFromPairs,
  mapQuad,
  type Alignment,
  type Frame,
  type Homography,
  type Point,
  type Quad,
} from '@stillscan/core';
import type { Burst, BurstOptions } from '@stillscan/testing';
import { createAlignStage } from './align';
import { notAborted, paintFrame, pixelsOf } from './frames.testing';
import {
  createBoxPage,
  createDetailBurst,
  NEARLY_BLANK_PAGE,
  TABLE_PAGE,
} from './scene.testing';

/** Points all over the page, in millimetres from its centre. */
const PAGE_POINTS: readonly Point[] = [-50, -25, 0, 25, 50].flatMap((x) =>
  [-65, -30, 0, 30, 65].map((y) => ({ x, y })),
);

const alignAll = async (
  reference: Frame,
  frames: readonly Frame[],
  quad?: Quad,
): Promise<readonly Alignment[]> => {
  const result = await createAlignStage()(
    { reference, frames, ...(quad && { quad }) },
    notAborted(),
  );
  if (!result.success) {
    throw new Error(result.error.detail);
  }
  return result.value;
};

/**
 * Aligns three frames to a fourth and gives the mean error over the page.
 *
 * With motion blur, a picture shows the mean of a path. That is not where the
 * page was when the shutter was half way, so the truth is the mean, taken
 * from the same burst at a higher frame rate.
 */
const meanErrors = async (
  options: Partial<BurstOptions>,
): Promise<readonly number[]> => {
  const { exposureTime = 1 / 100 } = options;
  const burst = createDetailBurst({ ...options, frameCount: 5 });
  const steps = Math.round(8 / exposureTime / 30);
  const moments = createDetailBurst({
    ...options,
    framesPerSecond: 30 * steps,
    frameCount: 5 * steps + 1,
  }).truth;
  const seenAt = (index: number, point: Point): Point => {
    const path = Array.from({ length: 9 }, (_, i) =>
      applyHomography(moments[index * steps + i - 4].tableToFrame, point),
    );
    return {
      x: path.reduce((sum, p) => sum + p.x, 0) / 9,
      y: path.reduce((sum, p) => sum + p.y, 0) / 9,
    };
  };
  const truthOf = (index: number): Homography | undefined =>
    homographyFromPairs(
      PAGE_POINTS.map((p) => ({ from: seenAt(1, p), to: seenAt(index, p) })),
    );
  const others = [2, 3, 4];
  const alignments = await alignAll(
    burst.frame(1),
    others.map(burst.frame),
    burst.truth[1].quad,
  );
  return alignments.map((alignment, i) => {
    const truth = truthOf(others[i]);
    if (!alignment.aligned || !truth) {
      return Infinity;
    }
    const errors = PAGE_POINTS.map((p) => {
      const place = seenAt(1, p);
      return distance(
        applyHomography(alignment.referenceToFrame, place),
        applyHomography(truth, place),
      );
    });
    return errors.reduce((sum, error) => sum + error, 0) / errors.length;
  });
};

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

// Rendering the bursts takes most of the time.
describe('createAlignStage', { timeout: 60_000 }, () => {
  it.each<readonly [string, Partial<BurstOptions>]>([
    ['seen from above', {}],
    ['turned and tilted', { turn: 4, tilt: { x: 20, y: 10 } }],
    ['in dim light', { brightness: 0.12, noise: 3 }],
  ])('finds a flat page to a tenth of a pixel, %s', async (_, options) => {
    expect(mean(await meanErrors(options))).toBeLessThan(0.1);
  });

  it('follows large movements', async () => {
    const options = { tremor: 1.5, exposureTime: 1 / 500 };
    const { truth } = createDetailBurst({ ...options, frameCount: 5 });
    const [a, b] = [truth[1].quad, truth[4].quad];
    expect(a && b && distance(a.topLeft, b.topLeft)).toBeGreaterThan(30);
    expect(mean(await meanErrors(options))).toBeLessThan(0.1);
  });

  it('does not lock on to the wrong row of a table', async () => {
    const page = createBoxPage(TABLE_PAGE);
    const errors = await meanErrors({
      page,
      tremor: 0.8,
      exposureTime: 1 / 500,
    });
    expect(Math.max(...errors)).toBeLessThan(0.15);
  });

  it('aligns a nearly blank page by its one line and its corners', async () => {
    const page = createBoxPage(NEARLY_BLANK_PAGE);
    expect(Math.max(...(await meanErrors({ page })))).toBeLessThan(0.4);
  });

  it('refuses frames that show something else, and a page without anything to hold on to', async () => {
    const burst = createDetailBurst({ frameCount: 2 });
    const other = createDetailBurst({
      seed: 9,
      frameCount: 1,
      page: createBoxPage(TABLE_PAGE),
      surface: 'wood',
    });
    const [good, wrong] = await alignAll(
      burst.frame(0),
      [burst.frame(1), other.frame(0)],
      burst.truth[0].quad,
    );
    expect(good.aligned).toBe(true);
    expect(wrong).toMatchObject({
      aligned: false,
      why: { reason: 'error-too-large', features: expect.any(Number) },
    });

    const blank = (): Frame => paintFrame(300, 400, () => [240, 240, 240]);
    expect(await alignAll(blank(), [blank()])).toEqual([
      {
        aligned: false,
        why: {
          reason: 'too-few-features',
          features: 0,
          tracked: 0,
          agreeing: 0,
        },
      },
    ]);
  });

  /** The page as a hand brings it into view and as it rests, with the noise of a dark picture. */
  const DARK = { brightness: 0.18, noise: 1.5, frameCount: 2, coverage: 0.7 };
  const errorBetween = (
    [from, i]: readonly [Burst, number],
    [to, j]: readonly [Burst, number],
    alignment: Alignment,
  ): number => {
    if (!alignment.aligned) {
      return Infinity;
    }
    const errors = PAGE_POINTS.map((p) =>
      distance(
        applyHomography(
          alignment.referenceToFrame,
          applyHomography(from.truth[i].tableToFrame, p),
        ),
        applyHomography(to.truth[j].tableToFrame, p),
      ),
    );
    return errors.reduce((sum, error) => sum + error, 0) / errors.length;
  };

  it.each<readonly [string, Partial<BurstOptions>]>([
    ['tilted', { tilt: { x: 9, y: -8 } }],
    ['turned', { turn: 9 }],
    ['further away', { coverage: 0.58 }],
    ['all of it', { turn: -5, tilt: { x: 7, y: 5 }, coverage: 0.62 }],
  ])(
    'follows a page that came to rest after the reference, %s',
    async (_, before) => {
      const early = createDetailBurst({ ...DARK, ...before });
      const late = createDetailBurst(DARK);
      // Corners are found in an older frame, so they are a little off.
      const old = (quad: Quad | undefined): Quad | undefined =>
        quad && mapQuad(quad, ({ x, y }) => ({ x: x - 12, y: y + 9 }));
      const quad = old(early.truth[0].quad);
      const quads = [old(late.truth[1].quad)];
      const result = await createAlignStage()(
        {
          reference: early.frame(0),
          frames: [late.frame(1)],
          quads,
          ...(quad && { quad }),
        },
        notAborted(),
      );
      const [alignment] = result.success ? result.value : [];
      expect(errorBetween([early, 0], [late, 1], alignment)).toBeLessThan(0.15);
    },
  );

  it('follows the page and not a shadow that moves over it', async () => {
    // Little print and a strong edge of light, which thumbnails could follow.
    const lines = [18, 40, 75, 110].flatMap((top) =>
      NEARLY_BLANK_PAGE.map(
        ([x, , width, height]) => [x + top / 4, top, width, height] as const,
      ),
    );
    const burst = createDetailBurst({
      ...DARK,
      frameCount: 3,
      page: createBoxPage(lines),
    });
    const shaded = (index: number, edge: number): Frame => {
      const frame = burst.frame(index);
      const { data, width } = pixelsOf(frame);
      for (let i = 0; i < data.length; i++) {
        const pixel = i >> 2;
        const along = (pixel % width) + 0.4 * Math.floor(pixel / width) - edge;
        data[i] *= i % 4 === 3 ? 1 : 1 - 0.45 / (1 + Math.exp(along / 20));
      }
      return frame;
    };
    const frames = [shaded(1, 620), shaded(2, 860)];
    const quads = burst.truth.slice(1).map(({ quad }) => quad);
    const result = await createAlignStage()(
      {
        reference: shaded(0, 380),
        frames,
        quads,
        ...(burst.truth[0].quad && { quad: burst.truth[0].quad }),
      },
      notAborted(),
    );
    const alignments = result.success ? result.value : [];
    const errors = alignments.map((alignment, i) =>
      errorBetween([burst, 0], [burst, i + 1], alignment),
    );
    expect(Math.max(...errors)).toBeLessThan(0.2);
  });

  it('stops when aborted and leaves the frames to their owner', async () => {
    const [reference, frame] = [0, 1].map(() =>
      paintFrame(200, 200, (x, y) => [(x * y) % 256, 0, 0]),
    );
    const result = await createAlignStage()(
      { reference, frames: [frame] },
      { signal: AbortSignal.abort() },
    );
    expect(result).toMatchObject({ error: { code: 'aborted' } });
    expect([reference.isClosed, frame.isClosed]).toEqual([false, false]);
  });
});
