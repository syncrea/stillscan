import {
  createFrame,
  IDENTITY_HOMOGRAPHY,
  translation,
  type AlignedFrame,
  type Frame,
  type FrameStack,
  type PixelImage,
  type StackReading,
} from '@stillscan/core';
import {
  createGraphicsProvider,
  fromHalfFloat,
  type GraphicsProvider,
} from '@stillscan/graphics';
import { createRandom } from '@stillscan/testing';
import { createAlignStage } from './align';
import { notAborted, paintFrame, pixelsOf } from './frames.testing';
import { createFuseStage } from './stack';
import { createScoreStage } from './score';
import { createDetailBurst } from './scene.testing';

const SIZE = 160;

let graphics: GraphicsProvider;
beforeAll(() => {
  graphics = createGraphicsProvider();
});
afterAll(() => graphics.dispose());

const inPlace = (frame: Frame): AlignedFrame => ({
  frame,
  referenceToFrame: IDENTITY_HOMOGRAPHY,
});

const valueOf = <T>(
  result:
    | { readonly success: true; readonly value: T }
    | { readonly success: false; readonly error: unknown },
): T => {
  if (!result.success) {
    throw new Error(JSON.stringify(result.error));
  }
  return result.value;
};

const open = async (reference: Frame): Promise<FrameStack> =>
  valueOf(await createFuseStage(graphics)({ reference }, notAborted()));

interface Fused {
  readonly picture: PixelImage;
  readonly readings: readonly StackReading[];
}

/** Adds one frame after the other. `atHand` limits how many earlier frames the stack can look at again. */
const fuse = async (
  reference: Frame,
  frames: readonly AlignedFrame[],
  atHand = 3,
): Promise<Fused> => {
  const stack = await open(reference);
  const readings: StackReading[] = [];
  let earlier: readonly AlignedFrame[] = [inPlace(reference)];
  for (const frame of frames) {
    readings.push(
      valueOf(await stack.add({ ...frame, earlier }, notAborted())),
    );
    earlier = [...earlier, frame].slice(0, atHand);
  }
  const picture = pixelsOf(valueOf(await stack.read(notAborted())));
  stack.close();
  return { picture, readings };
};

/** Green of a pixel, 0 to 255 with fractions. */
const at = ({ data, width }: PixelImage, x: number, y: number): number =>
  fromHalfFloat(data[(y * width + x) * 4 + 1]) * 255;

const flat = (value: number): Frame =>
  paintFrame(SIZE, SIZE, () => [value, value, value]);

/** Soft waves that any good interpolation can follow. */
const wave = (x: number, y: number): number =>
  128 + 50 * Math.sin(x / 3) + 40 * Math.cos(y / 4);

const waves = (dx = 0, dy = 0): Frame =>
  paintFrame(SIZE, SIZE, (x, y) => {
    const value = wave(x - dx, y - dy);
    return [value, value, value];
  });

/** Paper with a dark square on it. */
const covered = (): Frame =>
  paintFrame(SIZE, SIZE, (x, y) => {
    const value = x > 60 && x < 100 && y > 60 && y < 100 ? 90 : 200;
    return [value, value, value];
  });

/** Paper as a noisy camera sees it. */
const noisy = (seed: number, deviation: number): Frame => {
  const random = createRandom(seed);
  return paintFrame(SIZE, SIZE, () => {
    const value = 200 + deviation * random.normal();
    return [value, value, value];
  });
};

describe('createFuseStage', () => {
  it('gives the mean, finer than a byte', async () => {
    const dotted = paintFrame(SIZE, SIZE, (x, y) =>
      (x + y) % 7 === 0 ? [101, 101, 101] : [100, 100, 100],
    );
    const { picture } = await fuse(flat(100), [
      inPlace(flat(100)),
      inPlace(dotted),
    ]);
    expect(picture).toMatchObject({
      format: 'rgba16f',
      width: SIZE,
      height: SIZE,
    });
    expect(at(picture, 70, 70)).toBeGreaterThan(100.15);
    expect(at(picture, 70, 70)).toBeLessThan(100.6);
  });

  it('puts every frame in its place, between pixels too', async () => {
    const { picture } = await fuse(waves(), [
      { frame: waves(2.5, 0), referenceToFrame: translation(2.5, 0) },
      { frame: waves(-3.25, 5.5), referenceToFrame: translation(-3.25, 5.5) },
    ]);
    let worst = 0;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        worst = Math.max(worst, Math.abs(at(picture, x, y) - wave(x, y)));
      }
    }
    // Including the borders, where some frames have nothing to show.
    expect(worst).toBeLessThan(3);
  });

  it.each([
    ['only the reference', [1, 0, 0, 0, 0]],
    ['a frame in the middle', [0, 0, 1, 0, 0]],
    ['the first three frames', [1, 1, 1, 0, 0, 0, 0, 0, 0]],
  ])('leaves nothing behind of what covers %s', async (_, covers) => {
    const [reference, ...frames] = covers.map((isCovered) =>
      isCovered ? covered() : flat(200),
    );
    // Also when only the reference is at hand to fill the gap.
    for (const atHand of [1, 3]) {
      const { picture, readings } = await fuse(
        reference,
        frames.map(inPlace),
        atHand,
      );
      // In the middle, right at the outline and outside.
      [80, 61, 59, 100, 20].forEach((x) =>
        expect(Math.abs(at(picture, x, 80) - 200)).toBeLessThan(2),
      );
      expect(readings[readings.length - 1].isSettled).toBe(true);
    }
  });

  it('is not sure as long as the frames could be the wrong ones', async () => {
    const { readings } = await fuse(covered(), [
      inPlace(covered()),
      ...Array.from({ length: 5 }, () => inPlace(flat(200))),
    ]);
    // 2 covered against 5 clean ones is the first clear majority.
    expect(readings.map(({ isSettled }) => isSettled)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it('evens out the exposure to that of the reference', async () => {
    const scaled = (factor: number): Frame =>
      paintFrame(SIZE, SIZE, (x) => {
        const value = (x < 80 ? 100 : 180) * factor;
        return [value, value, value];
      });
    const { picture } = await fuse(scaled(1), [
      inPlace(scaled(1.1)),
      inPlace(scaled(0.9)),
      inPlace(scaled(1.2)),
    ]);
    expect(Math.abs(at(picture, 40, 80) - 100)).toBeLessThan(1);
    expect(Math.abs(at(picture, 120, 80) - 180)).toBeLessThan(1);
  });

  it('knows how much noise is left', async () => {
    const { picture, readings } = await fuse(
      noisy(0, 10),
      Array.from({ length: 7 }, (_, i) => inPlace(noisy(i + 1, 10))),
    );
    let sum = 0;
    for (let y = 20; y < 140; y++) {
      for (let x = 20; x < 140; x++) {
        sum += (at(picture, x, y) - 200) ** 2;
      }
    }
    // The reading leaves out that `read` sharpens a little.
    const actual = Math.sqrt(sum / 120 ** 2) / 200 / 1.17;
    const { noise, frameCount } = readings[6];
    expect(frameCount).toBe(8);
    expect(noise / actual).toBeGreaterThan(0.8);
    expect(noise / actual).toBeLessThan(1.25);
    expect(readings[0].noise).toBeGreaterThan(noise * 1.6);
  });

  it('keeps the timestamp and crop of the reference', async () => {
    const origin = {
      offset: { x: 5, y: 6 },
      fullSize: { width: 900, height: 900 },
    };
    const reference = createFrame(flat(10).content, { timestamp: 7, origin });
    const stack = await open(reference);
    expect(await stack.read(notAborted())).toMatchObject({
      value: { timestamp: 7, origin },
    });
    stack.close();
  });

  it('reports an abort and a lost GPU, and works again afterwards', async () => {
    const reference = flat(1);
    const input = { ...inPlace(flat(1)), earlier: [inPlace(reference)] };
    const stack = await open(reference);
    expect(
      await stack.add(input, { signal: AbortSignal.abort() }),
    ).toMatchObject({ error: { code: 'aborted' } });
    const current = graphics.get();
    if (current.success) {
      current.value.gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    expect(await stack.add(input, notAborted())).toMatchObject({
      error: { code: 'graphics-lost' },
    });
    stack.close();
    const next = await open(reference);
    expect(await next.add(input, notAborted())).toMatchObject({
      success: true,
    });
    next.close();
  });
});

describe('frames that are bitmaps', () => {
  const toBitmap = async (frame: Frame): Promise<Frame> => {
    const { data, width, height } = pixelsOf(frame);
    const bitmap = await createImageBitmap(
      new ImageData(new Uint8ClampedArray(data), width, height),
    );
    return createFrame({ type: 'bitmap', bitmap });
  };

  it('are scored and aligned like pixels in memory', async () => {
    const burst = createDetailBurst({
      imageSize: { width: 480, height: 640 },
      frameCount: 2,
    });
    const frames = [burst.frame(0), burst.frame(1)];
    const bitmaps = await Promise.all(frames.map(toBitmap));
    const { quad } = burst.truth[0];
    if (!quad) {
      throw new Error('no page');
    }
    const outcomes = await Promise.all(
      [frames, bitmaps].map(async ([reference, frame]) => ({
        score: await createScoreStage()(
          { frame: reference, quad },
          notAborted(),
        ),
        aligned: await createAlignStage()(
          { reference, frames: [frame], quad },
          notAborted(),
        ),
      })),
    );
    const [fromPixels, fromBitmaps] = outcomes.map(({ score, aligned }) => {
      if (!score.success || !aligned.success || !aligned.value[0].aligned) {
        throw new Error('failed');
      }
      return {
        sharpness: score.value.sharpness,
        shift: aligned.value[0].referenceToFrame[2],
      };
    });
    expect(fromBitmaps.sharpness / fromPixels.sharpness).toBeCloseTo(1, 1);
    expect(fromBitmaps.shift).toBeCloseTo(fromPixels.shift, 1);
  });
});
