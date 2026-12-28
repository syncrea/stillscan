import { quadFromSize, type Frame, type Quad } from '@stillscan/core';
import { createDetailBurst } from './scene.testing';
import { createScoreStage } from './score';
import { createLumaReader } from './luma';
import { boundsInside, measureEdgeSharpness } from './sharpness';
import { notAborted, paintFrame } from './frames.testing';

const imageSize = { width: 640, height: 850 };

const sharpnessOf = async (frame: Frame, quad?: Quad): Promise<number> => {
  const result = await createScoreStage()(
    { frame, ...(quad && { quad }) },
    notAborted(),
  );
  return result.success ? result.value.sharpness : NaN;
};

/** Deviation from the clean picture on its brightest spots, which are paper, as a share of their brightness. */
const trueNoise = (noisy: Frame, clean: Frame, quad?: Quad): number => {
  const read = createLumaReader();
  const { x, y, width, height } = boundsInside(
    quad ?? quadFromSize(clean),
    clean,
  );
  const [a, b] = [noisy, clean].map(
    (frame) =>
      read(frame, {
        area: { x, y, width, height },
        width,
        height,
        sampling: 'nearest',
      }).data,
  );
  const paper = [...b].sort((p, q) => p - q)[Math.floor(b.length * 0.7)];
  let [squares, count] = [0, 0];
  b.forEach((value, i) => {
    if (value > paper * 0.97) {
      squares += ((a[i] - value) / value) ** 2;
      count++;
    }
  });
  return Math.sqrt(squares / count);
};

describe('createScoreStage', { timeout: 60_000 }, () => {
  it('ranks steady frames above shaken ones, also in the noise of dim light', async () => {
    const burst = createDetailBurst({
      imageSize,
      tremor: 0.4,
      exposureTime: 1 / 30,
      brightness: 0.12,
      noise: 3,
      frameCount: 8,
    });
    const frames = await Promise.all(
      burst.truth.map(async ({ quad, motionBlur }, i) => ({
        motionBlur,
        sharpness: await sharpnessOf(burst.frame(i), quad),
      })),
    );
    const bySharpness = [...frames].sort((a, b) => b.sharpness - a.sharpness);
    const byBlur = [...frames].sort((a, b) => a.motionBlur - b.motionBlur);
    // The best three are among the four steadiest, the worst is one of the two shakiest.
    bySharpness
      .slice(0, 3)
      .forEach((frame) => expect(byBlur.slice(0, 4)).toContain(frame));
    expect(byBlur.slice(-2)).toContain(bySharpness[7]);
  });

  it('does not take noise for sharpness', async () => {
    const options = { imageSize, tremor: 0, frameCount: 1, brightness: 0.5 };
    const [clean, noisy] = [0, 3].map((noise) =>
      createDetailBurst({ ...options, noise }),
    );
    const { quad } = clean.truth[0];
    const quiet = await sharpnessOf(clean.frame(0), quad);
    expect(await sharpnessOf(noisy.frame(0), quad)).toBeLessThan(quiet * 1.05);

    const read = createLumaReader();
    const careful = [clean, noisy].map(
      (burst) => measureEdgeSharpness(read, burst.frame(0), quad).sharpness,
    );
    expect(careful[1] / careful[0]).toBeCloseTo(1, 1);
  });

  it('measures the noise on blank paper, whatever the light', async () => {
    const options = { imageSize, tremor: 0, frameCount: 1 };
    for (const [brightness, noise] of [
      [1, 1],
      [0.5, 1.5],
      [0.25, 2],
      [0.12, 3],
    ]) {
      const [clean, noisy] = [0, noise].map((amount) =>
        createDetailBurst({ ...options, brightness, noise: amount }).frame(0),
      );
      const { quad } = createDetailBurst({ ...options, brightness }).truth[0];
      const scored = await createScoreStage()(
        { frame: noisy, ...(quad && { quad }) },
        notAborted(),
      );
      const measured = (scored.success && scored.value.noise) || NaN;
      const truth = trueNoise(noisy, clean, quad);
      expect(measured / truth).toBeGreaterThan(0.8);
      expect(measured / truth).toBeLessThan(1.2);
    }
  });

  it('looks only at the page, and reports how bright it is', async () => {
    // Grey page on a desk of sharp stripes.
    const frame = paintFrame(400, 400, (x, y) =>
      x > 100 && x < 300 && y > 100 && y < 300
        ? [128, 128, 128]
        : (x >> 2) % 2
          ? [255, 255, 255]
          : [0, 0, 0],
    );
    const quad = {
      topLeft: { x: 100, y: 100 },
      topRight: { x: 300, y: 100 },
      bottomRight: { x: 300, y: 300 },
      bottomLeft: { x: 100, y: 300 },
    };
    const result = await createScoreStage()({ frame, quad }, notAborted());
    expect(result).toMatchObject({ success: true, value: { sharpness: 0 } });
    expect(result.success && result.value.brightness).toBeCloseTo(0.5, 2);
    expect(await sharpnessOf(frame)).toBeGreaterThan(0.1);
    expect(frame.isClosed).toBe(false);
  });

  /** The blur of two frames, in millimetres, as the stage estimates it. */
  const blurOf = async (
    options: Parameters<typeof createDetailBurst>[0],
    exposureTime?: number,
  ): Promise<readonly (number | undefined)[]> => {
    const burst = createDetailBurst({
      imageSize,
      tremor: 0,
      exposureTime: 1 / 100,
      frameCount: 2,
      framesPerSecond: 8,
      ...options,
    });
    const score = createScoreStage();
    const blurs: (number | undefined)[] = [];
    for (const [index, { quad }] of burst.truth.entries()) {
      const result = await score(
        {
          frame: burst.frame(index),
          ...(quad && { quad }),
          ...(exposureTime !== undefined && { exposureTime }),
        },
        notAborted(),
      );
      // The part of the page is 105 x 140 mm.
      const blur = result.success ? result.value.blur : NaN;
      blurs.push(blur && blur * Math.sqrt(105 * 140));
    }
    return blurs;
  };

  it('tells how far the page moved while the frame was exposed', async () => {
    const [first, second] = await blurOf({ drift: { x: 12, y: -9 } });
    // Nobody knows before there is a second frame.
    expect(first).toBeUndefined();
    // 15 mm per second for the assumed 30 ms.
    expect(second).toBeGreaterThan(0.4);
    expect(second).toBeLessThan(0.5);
    const [, short] = await blurOf({ drift: { x: 12, y: -9 } }, 10);
    expect(short).toBeGreaterThan(0.13);
    expect(short).toBeLessThan(0.17);
  });

  it('takes a page at rest for one, also with much noise', async () => {
    const [, bright] = await blurOf({});
    expect(bright).toBeLessThan(0.03);
    const [, dim] = await blurOf({ brightness: 0.12, noise: 3 });
    expect(dim).toBeLessThan(0.05);
  });

  it('counts a movement that is too far to follow, and none after a long pause', async () => {
    const [, far] = await blurOf({ drift: { x: 150, y: 90 } });
    expect(far).toBeGreaterThan(0.6);
    const [, late] = await blurOf({ framesPerSecond: 1 });
    expect(late).toBeUndefined();
  });
});
