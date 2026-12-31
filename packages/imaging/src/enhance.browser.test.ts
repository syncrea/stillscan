import {
  createFrame,
  type EnhancementPreset,
  type EnhancementStep,
  type Frame,
  type PixelImage,
  type Rect,
} from '@stillscan/core';
import { createGraphicsProvider, toHalfFloat } from '@stillscan/graphics';
import { createEnhanceStage } from './enhance';
import { enhancementSteps } from './presets';
import { createRectifyStage } from './rectify';
import {
  AREAS,
  COLOURS,
  context,
  meanColour,
  ok,
  paintTestPage,
  photograph,
  pixelsOf,
  softShadow,
  testPage,
} from './scenes.testing';

/** Blank paper in the light, across the soft edge and in the shadow. */
const BLANK: readonly Rect[] = [
  { x: 5, y: 60, width: 10, height: 20 },
  { x: 5, y: 250, width: 10, height: 20 },
  { x: 90, y: 262, width: 15, height: 12 },
  { x: 140, y: 262, width: 15, height: 12 },
  { x: 195, y: 60, width: 10, height: 20 },
  { x: 195, y: 180, width: 10, height: 20 },
  { x: 150, y: 190, width: 20, height: 10 },
  { x: 190, y: 270, width: 12, height: 15 },
];

/** One line of the faint print. */
const FAINT: Rect = { x: 21, y: 209, width: 60, height: 3.5 };
const BOLD: Rect = { x: 20.5, y: 22, width: 80, height: 6 };

const inner = ({ x, y, width, height }: Rect): Rect => ({
  x: x + width * 0.55,
  y: y + height * 0.55,
  width: width * 0.4,
  height: height * 0.4,
});

/** Share of the pixels in an area that are darker than a value. */
const darkShare = (image: PixelImage, area: Rect, limit: number): number => {
  const [sx, sy] = [image.width / 210, image.height / 297];
  let [dark, count] = [0, 0];
  for (let y = Math.ceil(area.y * sy); y < (area.y + area.height) * sy; y++) {
    for (let x = Math.ceil(area.x * sx); x < (area.x + area.width) * sx; x++) {
      dark += image.data[(y * image.width + x) * 4 + 1] < limit ? 1 : 0;
      count++;
    }
  }
  return dark / count;
};

const hue = ([r, g, b]: readonly number[]): number =>
  (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI;

const hueDifference = (a: readonly number[], b: readonly number[]): number =>
  Math.abs(((hue(a) - hue(b) + 540) % 360) - 180);

const spread = (values: readonly number[]): number =>
  Math.max(...values) - Math.min(...values);

const flat = (
  width: number,
  height: number,
  value: (x: number, y: number) => readonly [number, number, number],
): Frame =>
  createFrame({
    type: 'pixels',
    pixels: {
      format: 'rgba8',
      width,
      height,
      data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => {
        const pixel = i >> 2;
        return [...value(pixel % width, Math.floor(pixel / width)), 255][i % 4];
      }),
    },
  });

describe('enhance', () => {
  const graphics = createGraphicsProvider();
  const stage = createEnhanceStage(graphics);
  const pages = new Map<string, Frame>();
  const cache = new Map<string, PixelImage>();

  const run = async (
    frame: Frame,
    steps: readonly EnhancementStep[],
    frameCount = 1,
  ): Promise<PixelImage> =>
    pixelsOf(ok(await stage({ frame, steps, frameCount }, context)));

  const show = async (
    page: 'even' | 'shadow' | 'yellow' | 'warm' | 'bluish' | 'red',
    preset: EnhancementPreset,
  ): Promise<PixelImage> => {
    const key = `${page} ${preset}`;
    const known = cache.get(key);
    if (known) {
      return known;
    }
    const image = await run(
      pages.get(page) as Frame,
      enhancementSteps({ preset }),
    );
    cache.set(key, image);
    return image;
  };

  beforeAll(async () => {
    const rectify = createRectifyStage(graphics);
    const base = {
      document: testPage,
      paint: paintTestPage,
      imageSize: { width: 1080, height: 1440 },
      tilt: { x: 8, y: 6 },
      coverage: 0.85,
    };
    const scenes = {
      even: base,
      shadow: { ...base, light: softShadow(0.35) },
      warm: {
        ...base,
        brightness: 0.5,
        light: () => [1, 0.87, 0.62] as const,
      },
      // As strong as the cast an iPhone 13 delivered on 2026-12-31.
      bluish: { ...base, light: () => [0.24, 0.53, 1] as const },
      red: {
        ...base,
        paint: (...input: Parameters<typeof paintTestPage>) => {
          const [r, g, b] = paintTestPage(...input);
          return [r, g * 0.2, b * 0.2] as const;
        },
      },
      yellow: {
        ...base,
        light: softShadow(0.5),
        paint: (...input: Parameters<typeof paintTestPage>) => {
          const [r, g, b] = paintTestPage(...input);
          return [r, g * 0.95, b * 0.68] as const;
        },
      },
    };
    for (const [name, options] of Object.entries(scenes)) {
      const { frame, quad } = photograph(options);
      pages.set(name, ok(await rectify({ frame, quad }, context)).frame);
    }
  }, 60_000);
  afterAll(() => graphics.dispose());

  it('gives the same picture from the texture that was left on the GPU', async () => {
    const { frame, quad } = photograph({
      document: testPage,
      paint: paintTestPage,
      imageSize: { width: 540, height: 720 },
      tilt: { x: 8, y: 6 },
      coverage: 0.85,
    });
    const page = ok(
      await createRectifyStage(graphics)({ frame, quad }, context),
    ).frame;
    const upload = vi.spyOn(WebGL2RenderingContext.prototype, 'texImage2D');
    const steps = enhancementSteps({ preset: 'original' });
    const first = await run(page, steps);
    expect(upload).not.toHaveBeenCalled();
    // The second time there is nothing left to pick up.
    const second = await run(page, steps);
    expect(upload).toHaveBeenCalledOnce();
    upload.mockRestore();
    expect(first.data).toEqual(second.data);
    const colour = enhancementSteps({ preset: 'colour' });
    const again = ok(
      await createRectifyStage(graphics)({ frame, quad }, context),
    ).frame;
    expect((await run(again, colour)).data).toEqual(
      (await run(page, colour)).data,
    );
  });

  it('makes the paper evenly white across a soft shadow', async () => {
    const before = pixelsOf(pages.get('shadow') as Frame);
    const levels = (image: PixelImage): readonly number[] =>
      BLANK.map((area) => meanColour(image, testPage.size, area)[1]);
    expect(spread(levels(before))).toBeGreaterThan(80);
    for (const preset of ['colour', 'grey'] as const) {
      const after = levels(await show('shadow', preset));
      expect(spread(after)).toBeLessThan(5);
      expect(Math.min(...after)).toBeGreaterThan(248);
    }
  });

  it.each(['even', 'shadow'] as const)(
    'keeps coloured areas, photos and light grey print (%s light)',
    async (light) => {
      const image = await show(light, 'colour');
      const at = (area: Rect): readonly number[] =>
        meanColour(image, testPage.size, area);
      for (const name of ['blue', 'yellow', 'red'] as const) {
        const colour = at(inner(AREAS[name]));
        expect(hueDifference(colour, COLOURS[name])).toBeLessThan(6);
        expect(spread(colour)).toBeGreaterThan(0.8 * spread(COLOURS[name]));
      }
      const paper = at(BLANK[0])[1];
      expect(paper - at(inner(AREAS.greyField))[1]).toBeGreaterThan(30);
      expect(paper - at(inner(AREAS.lightGreyField))[1]).toBeGreaterThan(6);
      // The sky of the photo keeps its gradient.
      const { x, y } = AREAS.photo;
      const sky = [3, 20].map((down) =>
        at({ x: x + 5, y: y + down, width: 20, height: 3 }),
      );
      expect(sky[1][0] - sky[0][0]).toBeGreaterThan(12);
      // A field that the shadow crosses is even afterwards.
      const red = [2, 28].map((right) =>
        at({ x: AREAS.red.x + right, y: 118, width: 12, height: 8 }),
      );
      expect(Math.abs(red[0][0] - red[1][0])).toBeLessThan(12);
    },
  );

  it('makes print darker and does not clip faint print', async () => {
    const before = pixelsOf(pages.get('shadow') as Frame);
    const after = await show('shadow', 'colour');
    expect(darkShare(after, BOLD, 40)).toBeGreaterThan(
      darkShare(before, BOLD, 40),
    );
    expect(darkShare(after, FAINT, 244)).toBeGreaterThan(0.12);
  });

  it.each(['even', 'shadow', 'yellow', 'warm'] as const)(
    'turns a page black and white with readable faint print (%s)',
    async (page) => {
      const image = await show(page, 'black-white');
      expect(image.data.every((v) => v === 0 || v === 255)).toBe(true);
      const faint = darkShare(image, FAINT, 128);
      expect(faint).toBeGreaterThan(0.1);
      expect(faint).toBeLessThan(0.35);
      for (const area of [
        ...BLANK,
        inner(AREAS.greyField),
        inner(AREAS.lightGreyField),
      ]) {
        expect(darkShare(image, area, 128)).toBeLessThan(0.001);
      }
      // The dark bar at the top stays dark.
      const bar = { x: 10, y: 2, width: 190, height: 5 };
      expect(darkShare(image, bar, 128)).toBeGreaterThan(0.99);
    },
  );

  it.each(['warm', 'bluish', 'yellow'] as const)(
    'makes the paper white, whether the light or the paper has the colour (%s)',
    async (page) => {
      const paper = meanColour(
        await show(page, 'colour'),
        testPage.size,
        BLANK[0],
      );
      expect(spread(paper)).toBeLessThan(6);
      expect(Math.min(...paper)).toBeGreaterThan(240);
    },
  );

  it('leaves a page printed in a deep colour coloured', async () => {
    const [r, g, b] = meanColour(
      await show('red', 'colour'),
      testPage.size,
      BLANK[0],
    );
    expect(r - Math.max(g, b)).toBeGreaterThan(100);
  });

  it('leaves the original untouched, byte by byte', async () => {
    const source = pages.get('even') as Frame;
    const image = await run(source, []);
    const { data } = pixelsOf(source);
    expect(image.data.every((v, i) => v === data[i])).toBe(true);
    expect(source.isClosed).toBe(false);
  });

  it('dithers what is finer than a byte', async () => {
    const [width, height] = [256, 64];
    const value = 100.5 / 255;
    const frame = createFrame({
      type: 'pixels',
      pixels: {
        format: 'rgba16f',
        width,
        height,
        data: new Uint16Array(width * height * 4).fill(toHalfFloat(value)),
      },
    });
    const { data } = await run(frame, []);
    const reds = [...data].filter((_, i) => i % 4 === 0);
    expect(new Set(reds)).toEqual(new Set([100, 101]));
    expect(reds.reduce((sum, v) => sum + v, 0) / reds.length).toBeCloseTo(
      100.5,
      1,
    );
  });

  it('sharpens an edge more for a stack, without halos', async () => {
    const ramp = [200, 200, 200, 185, 155, 110, 75, 60, 60, 60];
    const edge = flat(60, 40, (x) => {
      const v = ramp[Math.min(Math.max(x - 25, 0), 9)];
      return [v, v, v];
    });
    const steps = [{ type: 'sharpen', strength: 1, radius: 0.02 }] as const;
    const slope = async (frameCount: number): Promise<number> => {
      const { data } = await run(edge, steps, frameCount);
      const row = [...data.slice(20 * 60 * 4, 21 * 60 * 4)].filter(
        (_, i) => i % 4 === 0,
      );
      expect(Math.max(...row)).toBeLessThan(210);
      expect(Math.min(...row)).toBeGreaterThan(50);
      return row[29] - row[31];
    };
    const single = await slope(1);
    expect(single).toBeGreaterThan(85);
    expect(await slope(10)).toBeGreaterThan(single);
  });

  it('does nothing at strength 0 and moves the threshold with its bias', async () => {
    const page = pages.get('even') as Frame;
    const { data } = pixelsOf(page);
    const none = await run(page, [
      { type: 'even-light', strength: 0, radius: 0.01 },
      { type: 'white-balance', strength: 0 },
      { type: 'contrast', strength: 0 },
      { type: 'sharpen', strength: 0, radius: 0.001 },
    ]);
    let largest = 0;
    none.data.forEach((v, i) => {
      largest = Math.max(largest, Math.abs(v - data[i]));
    });
    expect(largest).toBeLessThanOrEqual(1);
    const black = async (thresholdBias: number): Promise<number> =>
      darkShare(
        await run(
          page,
          enhancementSteps({
            preset: 'black-white',
            parameters: { thresholdBias },
          }),
        ),
        { x: 20, y: 34, width: 100, height: 12 },
        128,
      );
    expect(await black(-0.5)).toBeGreaterThan(await black(0.5));
  });

  it('stops when aborted', async () => {
    expect(
      await stage(
        {
          frame: pages.get('even') as Frame,
          steps: enhancementSteps({ preset: 'colour' }),
          frameCount: 1,
        },
        { signal: AbortSignal.abort() },
      ),
    ).toMatchObject({ error: { code: 'aborted' } });
  });
});
