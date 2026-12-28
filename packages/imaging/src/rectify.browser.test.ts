import {
  createFrame,
  mapQuad,
  quadFromSize,
  type Frame,
  type PixelImage,
  type Point,
  type RectifiedPage,
  type RectifyInput,
} from '@stillscan/core';
import {
  createGraphicsProvider,
  fromHalfFloat,
  toHalfFloat,
  type GraphicsProvider,
} from '@stillscan/graphics';
import type { FictionalDocument } from '@stillscan/testing';
import { createRectifyStage, type RectifyOptions } from './rectify';
import {
  context,
  ok,
  photograph,
  pixelsOf,
  type Scene,
} from './scenes.testing';

const A4 = { width: 210, height: 297 };

/** Squares of 4 mm on a grid whose centres are known. */
const MARKS: readonly Point[] = [0, 1, 2, 3, 4].flatMap((column) =>
  [0, 1, 2, 3, 4, 5, 6].map((row) => ({
    x: 7 + column * 49,
    y: 7 + row * 47,
  })),
);

const grid: FictionalDocument = {
  kind: 'form',
  size: A4,
  texts: [],
  blocks: MARKS.map(({ x, y }) => ({
    x: x - 2,
    y: y - 2,
    width: 4,
    height: 4,
    colour: [20, 20, 20],
  })),
};

/** Distance of every mark from where it belongs, in pixels. */
const markErrors = ({ width, height, data }: PixelImage): readonly number[] => {
  const [sx, sy] = [width / A4.width, height / A4.height];
  return MARKS.map((mark) => {
    let [sum, sumX, sumY] = [0, 0, 0];
    for (let y = Math.round((mark.y - 5) * sy); y < (mark.y + 5) * sy; y++) {
      for (let x = Math.round((mark.x - 5) * sx); x < (mark.x + 5) * sx; x++) {
        const dark = Math.max(0, 200 - data[(y * width + x) * 4]);
        sum += dark;
        sumX += dark * (x + 0.5);
        sumY += dark * (y + 0.5);
      }
    }
    return Math.hypot(sumX / sum - mark.x * sx, sumY / sum - mark.y * sy);
  });
};

const ratioError = ({ frame }: RectifiedPage): number =>
  Math.abs(((frame.width / frame.height) * 297) / 210 - 1);

const withTextureLimit = (
  provider: GraphicsProvider,
  maxTextureSize: number,
): GraphicsProvider => ({
  ...provider,
  get: () => {
    const got = provider.get();
    return got.success
      ? {
          success: true,
          value: {
            ...got.value,
            capabilities: { ...got.value.capabilities, maxTextureSize },
          },
        }
      : got;
  },
});

const asHalfFloats = ({ width, height, data }: PixelImage): PixelImage => ({
  format: 'rgba16f',
  width,
  height,
  data: Uint16Array.from(data, (v) => toHalfFloat(v / 255)),
});

const meanDifference = (a: PixelImage, b: PixelImage): number => {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  const value = (image: PixelImage, i: number): number =>
    image.format === 'rgba8'
      ? image.data[i]
      : fromHalfFloat(image.data[i]) * 255;
  let sum = 0;
  for (let i = 0; i < a.data.length; i++) {
    sum += Math.abs(value(a, i) - value(b, i));
  }
  return sum / a.data.length;
};

describe('rectify', () => {
  const graphics = createGraphicsProvider();
  let scene: Scene;

  beforeAll(() => {
    scene = photograph({
      document: grid,
      tilt: { x: 22, y: 14 },
      turn: 4,
      coverage: 0.8,
      imageSize: { width: 1080, height: 1440 },
    });
  });
  afterAll(() => graphics.dispose());

  const rectify = async (
    input: Partial<RectifyInput> = {},
    options?: RectifyOptions,
    provider = graphics,
  ): Promise<RectifiedPage> =>
    ok(
      await createRectifyStage(provider, options)(
        { frame: scene.frame, quad: scene.quad, ...input },
        context,
      ),
    );

  it('gives a tilted A4 page its proportions and puts everything in its place', async () => {
    const page = await rectify();
    expect(page.proportions.format).toBe('a-series');
    expect(ratioError(page)).toBeLessThan(0.001);
    // Straight lines stay straight when every mark of the grid is in place.
    const errors = markErrors(pixelsOf(page.frame));
    expect(Math.max(...errors)).toBeLessThan(0.5);
    expect(scene.frame.isClosed).toBe(false);
  });

  it('uses a known focal length for a steep tilt over one axis', async () => {
    const steep = photograph({
      document: grid,
      tilt: { x: 38, y: 0 },
      coverage: 0.7,
      imageSize: { width: 720, height: 960 },
    });
    const page = await rectify({
      frame: steep.frame,
      quad: steep.quad,
      focalLength: steep.focalLength,
    });
    expect(page.proportions.format).toBe('a-series');
    expect(ratioError(page)).toBeLessThan(0.002);
  });

  it('keeps given proportions', async () => {
    const proportions = { aspectRatio: 0.5, format: 'custom' } as const;
    const { frame, proportions: used } = await rectify({ proportions });
    expect(used).toEqual(proportions);
    expect(frame.width / frame.height).toBeCloseTo(0.5, 2);
  });

  it('gives the same page for every kind of frame', async () => {
    const expected = pixelsOf((await rectify()).frame);
    const pixels = pixelsOf(scene.frame);
    const image = new ImageData(
      new Uint8ClampedArray(pixels.data),
      pixels.width,
      pixels.height,
    );
    const bitmap = await createImageBitmap(image);
    const frames: Frame[] = [
      createFrame({ type: 'pixels', pixels: asHalfFloats(pixels) }),
      createFrame({ type: 'bitmap', bitmap }),
    ];
    for (const frame of frames) {
      const page = await rectify({ frame });
      expect(meanDifference(pixelsOf(page.frame), expected)).toBeLessThan(0.6);
      frame.close();
    }
  });

  it('takes video frames', async () => {
    const pixels = pixelsOf(scene.frame);
    const canvas = new OffscreenCanvas(pixels.width, pixels.height);
    canvas
      .getContext('2d')
      ?.putImageData(
        new ImageData(
          new Uint8ClampedArray(pixels.data),
          pixels.width,
          pixels.height,
        ),
        0,
        0,
      );
    const frame = createFrame({
      type: 'video-frame',
      videoFrame: new VideoFrame(canvas, { timestamp: 0 }),
    });
    const page = await rectify({ frame });
    frame.close();
    expect(Math.max(...markErrors(pixelsOf(page.frame)))).toBeLessThan(0.6);
  });

  it('keeps half floats, and measures a crop in the full picture', async () => {
    const pixels = pixelsOf(scene.frame);
    const [left, top] = [30, 20];
    const [width, height] = [pixels.width - left, pixels.height - top];
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const start = ((y + top) * pixels.width + left) * 4;
      data.set(pixels.data.subarray(start, start + width * 4), y * width * 4);
    }
    const frame = createFrame(
      {
        type: 'pixels',
        pixels: asHalfFloats({ format: 'rgba8', width, height, data }),
      },
      { origin: { offset: { x: left, y: top }, fullSize: pixels } },
    );
    const quad = mapQuad(scene.quad, ({ x, y }) => ({
      x: x - left,
      y: y - top,
    }));
    const page = await rectify({ frame, quad });
    expect(pixelsOf(page.frame).format).toBe('rgba16f');
    expect(
      meanDifference(pixelsOf(page.frame), pixelsOf((await rectify()).frame)),
    ).toBeLessThan(0.6);
  });

  it('crops and scales down what the GPU cannot take whole', async () => {
    const page = await rectify({}, {}, withTextureLimit(graphics, 700));
    expect(Math.max(page.frame.width, page.frame.height)).toBeLessThanOrEqual(
      700,
    );
    expect(Math.max(...markErrors(pixelsOf(page.frame)))).toBeLessThan(0.5);
    const half = createFrame({
      type: 'pixels',
      pixels: asHalfFloats(pixelsOf(scene.frame)),
    });
    expect(
      await createRectifyStage(withTextureLimit(graphics, 700))(
        { frame: half, quad: scene.quad },
        context,
      ),
    ).toMatchObject({ error: { code: 'image-too-large' } });
  });

  it('averages detail that is too fine for the output instead of flickering', async () => {
    const size = { width: 400, height: 400 };
    const data = Uint8ClampedArray.from({ length: 640_000 }, (_, i) =>
      ((i >> 2) + Math.floor((i >> 2) / 400)) % 2 ? 255 : 0,
    );
    const { frame } = await rectify(
      {
        frame: createFrame({
          type: 'pixels',
          pixels: { format: 'rgba8', ...size, data },
        }),
        quad: quadFromSize(size),
        proportions: { aspectRatio: 1, format: 'custom' },
      },
      { maxPixels: 170 * 170 },
    );
    expect(frame.width).toBe(170);
    const values = pixelsOf(frame).data.filter((_, i) => i % 4 === 0);
    const inner = values.filter(
      (_, i) => i % 170 > 5 && i % 170 < 165 && i > 850 && i < 28_000,
    );
    expect(Math.min(...inner)).toBeGreaterThan(105);
    expect(Math.max(...inner)).toBeLessThan(150);
  });

  it('shows what the camera did not see as white', async () => {
    const size = { width: 200, height: 200 };
    const quad = mapQuad(quadFromSize(size), (p) => ({
      x: p.x - 100,
      y: p.y + 100,
    }));
    const { data } = pixelsOf(
      (
        await rectify({
          quad,
          proportions: { aspectRatio: 1, format: 'custom' },
        })
      ).frame,
    );
    // The left half of row 50 lies outside the picture, the right half shows the table.
    const row = 50 * 200 * 4;
    expect(data[row + 40 * 4]).toBe(255);
    expect(data[row + 160 * 4]).toBeLessThan(200);
  });

  it('fails with a code for impossible corners and when aborted', async () => {
    const stage = createRectifyStage(graphics);
    const { topLeft, topRight } = scene.quad;
    const crossed = { ...scene.quad, topLeft: topRight, topRight: topLeft };
    expect(
      await stage({ frame: scene.frame, quad: crossed }, context),
    ).toMatchObject({ error: { code: 'invalid-corners' } });
    expect(
      await stage(
        { frame: scene.frame, quad: scene.quad },
        { signal: AbortSignal.abort() },
      ),
    ).toMatchObject({ error: { code: 'aborted' } });
  });
});
