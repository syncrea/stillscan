import {
  createFrame,
  IDENTITY_HOMOGRAPHY,
  translation,
  type AlignedFrame,
  type Frame,
  type PixelImage,
} from '@stillscan/core';
import {
  createGraphicsProvider,
  fromHalfFloat,
  type GraphicsProvider,
} from '@stillscan/graphics';
import { createAlignStage } from './align';
import { notAborted, paintFrame, pixelsOf } from './frames.testing';
import { createFuseStage } from './fuse';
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

const fuse = async (
  reference: Frame,
  frames: readonly AlignedFrame[],
): Promise<PixelImage> => {
  const result = await createFuseStage(graphics)(
    { reference, frames },
    notAborted(),
  );
  if (!result.success) {
    throw new Error(`${result.error.code} ${result.error.detail}`);
  }
  return pixelsOf(result.value);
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

describe('createFuseStage', () => {
  it('gives the mean, finer than a byte', async () => {
    const result = await fuse(flat(100), [
      inPlace(flat(101)),
      inPlace(flat(101)),
    ]);
    expect(result).toMatchObject({
      format: 'rgba16f',
      width: SIZE,
      height: SIZE,
    });
    // Brightness is brought to the reference's first, so this is not 100.67.
    expect(at(result, 80, 80)).toBeCloseTo(100, 0);
    // Dots of one step, on in one frame of three.
    const dotted = paintFrame(SIZE, SIZE, (x, y) =>
      (x + y) % 7 === 0 ? [101, 101, 101] : [100, 100, 100],
    );
    const mixed = await fuse(flat(100), [inPlace(flat(100)), inPlace(dotted)]);
    expect(at(mixed, 70, 70)).toBeGreaterThan(100.15);
    expect(at(mixed, 70, 70)).toBeLessThan(100.5);
  });

  it('puts every frame in its place, between pixels too', async () => {
    const result = await fuse(waves(), [
      { frame: waves(2.5, 0), referenceToFrame: translation(2.5, 0) },
      { frame: waves(-3.25, 5.5), referenceToFrame: translation(-3.25, 5.5) },
    ]);
    let worst = 0;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        worst = Math.max(worst, Math.abs(at(result, x, y) - wave(x, y)));
      }
    }
    // Including the borders, where some frames have nothing to show.
    expect(worst).toBeLessThan(2);
  });

  it('leaves out what only one frame shows, also when that is the reference', async () => {
    const covered = (): Frame =>
      paintFrame(SIZE, SIZE, (x, y) => {
        const value = x > 60 && x < 100 && y > 60 && y < 100 ? 90 : 200;
        return [value, value, value];
      });
    const clean = (): AlignedFrame => inPlace(flat(200));
    const asFrame = await fuse(flat(200), [
      inPlace(covered()),
      clean(),
      clean(),
    ]);
    const asReference = await fuse(covered(), [clean(), clean(), clean()]);
    [asFrame, asReference].forEach((result) =>
      // In the middle, right at the outline and outside.
      [80, 61, 59, 100, 20].forEach((x) =>
        expect(Math.abs(at(result, x, 80) - 200)).toBeLessThan(2),
      ),
    );
  });

  it('evens out the exposure to that of the reference', async () => {
    const scaled = (factor: number): Frame =>
      paintFrame(SIZE, SIZE, (x) => {
        const value = (x < 80 ? 100 : 180) * factor;
        return [value, value, value];
      });
    const result = await fuse(scaled(1), [
      inPlace(scaled(1.1)),
      inPlace(scaled(0.9)),
      inPlace(scaled(1.2)),
    ]);
    expect(Math.abs(at(result, 40, 80) - 100)).toBeLessThan(1);
    expect(Math.abs(at(result, 120, 80) - 180)).toBeLessThan(1);
  });

  it('keeps the timestamp and crop of the reference', async () => {
    const pixels = pixelsOf(flat(10));
    const origin = {
      offset: { x: 5, y: 6 },
      fullSize: { width: 900, height: 900 },
    };
    const reference = createFrame(
      { type: 'pixels', pixels },
      { timestamp: 7, origin },
    );
    const result = await createFuseStage(graphics)(
      { reference, frames: [inPlace(flat(10))] },
      notAborted(),
    );
    expect(result).toMatchObject({ value: { timestamp: 7, origin } });
  });

  it('reports an abort and a lost GPU, and works again afterwards', async () => {
    const input = { reference: flat(1), frames: [inPlace(flat(1))] };
    const stage = createFuseStage(graphics);
    expect(await stage(input, { signal: AbortSignal.abort() })).toMatchObject({
      error: { code: 'aborted' },
    });
    const running = stage(input, notAborted());
    const current = graphics.get();
    if (current.success) {
      current.value.gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    expect(await running).toMatchObject({ error: { code: 'graphics-lost' } });
    expect(await stage(input, notAborted())).toMatchObject({ success: true });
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
