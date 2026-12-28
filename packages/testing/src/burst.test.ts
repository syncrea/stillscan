import {
  applyHomography,
  distance,
  estimateAspectRatio,
  isValidQuad,
  type PixelImage,
  type Point,
  type Size,
} from '@stillscan/core';
import { createBurst, type BurstOptions } from './burst';
import { createDocument } from './documents';
import { drawPatternPage } from './page-image';

const imageSize: Size = { width: 240, height: 320 };
const document = createDocument('invoice', 4);
const patternPage = {
  image: drawPatternPage(document, 2),
  size: document.size,
};

/** A white 100 x 140 mm card with one black 6 mm square, off centre. */
const dotCentre: Point = { x: 65, y: 40 };
const dotPage = ((): NonNullable<BurstOptions['page']> => {
  const [width, height] = [400, 560];
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 148; y < 172; y++) {
    for (let x = 248; x < 272; x++) {
      data.set([0, 0, 0], (y * width + x) * 4);
    }
  }
  return {
    image: { format: 'rgba8', width, height, data },
    size: { width: 100, height: 140 },
  };
})();

/** Centre of darkness around a point. */
const findDot = ({ data, width }: PixelImage, near: Point): Point => {
  let [sum, sx, sy] = [0, 0, 0];
  for (let y = Math.round(near.y) - 15; y < near.y + 15; y++) {
    for (let x = Math.round(near.x) - 15; x < near.x + 15; x++) {
      const weight = Math.max(0, 200 - data[(y * width + x) * 4]);
      sum += weight;
      sx += weight * (x + 0.5);
      sy += weight * (y + 0.5);
    }
  }
  return { x: sx / sum, y: sy / sum };
};

const gradientEnergy = ({ data, width, height }: PixelImage): number => {
  let sum = 0;
  for (let i = 4; i < width * height * 4; i += 4) {
    sum += (data[i + 1] - data[i - 3]) ** 2;
  }
  return sum;
};

/** Compares every byte. `toEqual` does too, but takes seconds for a picture on a slow machine. */
const hasSameBytes = (a: PixelImage, b: PixelImage): boolean =>
  a.data.length === b.data.length &&
  a.data.every((value, index) => value === b.data[index]);

describe('createBurst', () => {
  it('gives the same bytes for the same seed, and others for another', () => {
    const options = { imageSize, page: patternPage, frameCount: 2 };
    const first = createBurst({ ...options, seed: 1 }).render(1);
    const again = createBurst({ ...options, seed: 1 }).render(1);
    const other = createBurst({ ...options, seed: 2 }).render(1);
    expect(hasSameBytes(again, first)).toBe(true);
    expect(hasSameBytes(other, first)).toBe(false);
  });

  it('puts things exactly where the truth says', () => {
    const burst = createBurst({
      seed: 3,
      imageSize,
      page: dotPage,
      tilt: { x: 20, y: -15 },
      turn: 8,
      noise: 0,
      falloff: 0,
      frameCount: 6,
      tremor: 0.3,
      exposureTime: 1 / 500,
    });
    burst.truth.forEach(({ tableToFrame }, index) => {
      const expected = applyHomography(tableToFrame, {
        x: dotCentre.x - 50,
        y: dotCentre.y - 70,
      });
      const found = findDot(burst.render(index), expected);
      expect(distance(found, expected)).toBeLessThan(0.15);
      const mapped = applyHomography(
        burst.referenceToFrame(0, index),
        applyHomography(burst.truth[0].tableToFrame, { x: 15, y: -30 }),
      );
      expect(distance(mapped, expected)).toBeLessThan(1e-6);
    });
    // The hand moved, so the test above compared different places.
    const [a, b] = [burst.truth[0].tableToFrame, burst.truth[5].tableToFrame];
    expect(
      distance({ x: a[2], y: a[5] }, { x: b[2], y: b[5] }),
    ).toBeGreaterThan(0.3);
  });

  it('shows a tilted page whose corners give back its true proportions', () => {
    const burst = createBurst({
      seed: 5,
      imageSize,
      page: patternPage,
      tilt: { x: 25, y: 20 },
      coverage: 0.7,
    });
    const quad = burst.truth[0].quad;
    if (!quad) {
      throw new Error('no page');
    }
    expect(isValidQuad(quad)).toBe(true);
    const result = estimateAspectRatio({ quad, imageSize });
    expect(result.success && result.value.aspectRatio).toBeCloseTo(210 / 297);
    expect(result.success && result.value.focalLength).toBeCloseTo(
      burst.focalLength,
    );
  });

  it('has no corners without a page', () => {
    const burst = createBurst({ seed: 1, imageSize, surface: 'clutter' });
    expect(burst.truth.every(({ quad }) => quad === undefined)).toBe(true);
    expect(burst.render(0).data).toHaveLength(240 * 320 * 4);
  });

  it('moves the page at a steady speed, and blurs it by as much', () => {
    const burst = createBurst({
      seed: 1,
      imageSize,
      page: patternPage,
      tremor: 0,
      drift: { x: 30, y: 40 },
      exposureTime: 1 / 25,
      framesPerSecond: 10,
    });
    const [a, b] = burst.truth;
    const scale = burst.pixelsPerMillimetre;
    const moved = distance(
      { x: a.tableToFrame[2], y: a.tableToFrame[5] },
      { x: b.tableToFrame[2], y: b.tableToFrame[5] },
    );
    // 50 mm per second.
    expect(moved / a.tableToFrame[8] / scale).toBeCloseTo(5);
    expect(b.motionBlur / scale).toBeCloseTo(2);
  });

  it('blurs the frames in which the hand moved most', () => {
    const burst = createBurst({
      seed: 8,
      imageSize,
      page: patternPage,
      noise: 0,
      flicker: 0,
      tremor: 0.8,
      exposureTime: 1 / 30,
    });
    const byBlur = burst.truth
      .map(({ motionBlur }, index) => ({ motionBlur, index }))
      .sort((a, b) => a.motionBlur - b.motionBlur);
    const [steadiest, shakiest] = [byBlur[0], byBlur[byBlur.length - 1]];
    expect(shakiest.motionBlur).toBeGreaterThan(2 * steadiest.motionBlur);
    expect(gradientEnergy(burst.render(steadiest.index))).toBeGreaterThan(
      1.2 * gradientEnergy(burst.render(shakiest.index)),
    );
  });

  it('gets darker and noisier in dim light', () => {
    const measure = (options: Partial<BurstOptions>) => {
      const { data } = createBurst({
        seed: 2,
        imageSize,
        page: dotPage,
        flicker: 0,
        falloff: 0,
        tremor: 0,
        ...options,
      }).render(0);
      // A blank strip of the card, right in the middle of the picture.
      const values = Array.from(
        { length: 40 },
        (_, i) => data[(200 * 240 + 100 + i) * 4 + 1],
      );
      const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
      const variance =
        values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
      return { mean, deviation: Math.sqrt(variance) };
    };
    const good = measure({ brightness: 0.7 });
    const dim = measure({ brightness: 0.1, noise: 3 });
    expect(good.mean).toBeGreaterThan(200);
    expect(dim.mean).toBeLessThan(110);
    expect(dim.deviation).toBeGreaterThan(2 * good.deviation);
    expect(good.deviation).toBeGreaterThan(1);
  });

  it('comes to rest from another position', () => {
    const options = {
      seed: 3,
      imageSize,
      page: patternPage,
      framesPerSecond: 4,
    };
    const still = createBurst(options).truth;
    const arriving = createBurst({
      ...options,
      arrival: { duration: 1, turn: 8, shift: { x: 0.1, y: 0 }, distance: 0.2 },
    }).truth;
    const apart = still.map(({ quad }, i) => {
      const other = arriving[i].quad;
      return quad && other ? distance(quad.topLeft, other.topLeft) : NaN;
    });
    expect(apart[0]).toBeGreaterThan(15);
    expect(apart[2]).toBeLessThan(apart[0]);
    expect(apart[4]).toBe(0);
  });

  it('leaves noise as strong when it is made of blotches', () => {
    const [clean, fine, soft] = [
      { noise: 0 },
      { noise: 3 },
      { noise: 3, grain: 2 },
    ].map((noise) =>
      createBurst({ seed: 3, imageSize, frameCount: 1, ...noise }).render(0),
    );
    const noiseOf = ({ data }: PixelImage): Float32Array =>
      Float32Array.from(
        { length: data.length / 4 },
        (_, i) => data[i * 4 + 1] - clean.data[i * 4 + 1],
      );
    /** Mean product with the pixel this far to the right. */
    const product = (values: Float32Array, step: number): number =>
      values.reduce((sum, v, i) => sum + v * (values[i + step] ?? 0), 0) /
      values.length;
    const [a, b] = [noiseOf(fine), noiseOf(soft)];
    expect(product(b, 0) / product(a, 0)).toBeCloseTo(1, 1);
    expect(Math.abs(product(a, 1) / product(a, 0))).toBeLessThan(0.05);
    expect(product(b, 1) / product(b, 0)).toBeGreaterThan(0.6);
  });
});
