/** Test helper: photographed fictional pages with known light, colours and corners. Browser only. */
import {
  applyHomography,
  createFrame,
  invertHomography,
  type Frame,
  type PixelImage,
  type Point,
  type Quad,
  type Rect,
  type Result,
  type Size,
  type StageContext,
} from '@stillscan/core';
import {
  createBurst,
  createDocument,
  drawDocument,
  type BlockItem,
  type BurstOptions,
  type FictionalDocument,
  type TextItem,
} from '@stillscan/testing';
import { toEncoded, toLinear } from './colour';

export const context: StageContext = { signal: new AbortController().signal };

export const ok = <T>(result: Result<T>): T => {
  if (!result.success) {
    throw new Error(`${result.error.code} ${result.error.detail ?? ''}`);
  }
  return result.value;
};

export const pixelsOf = ({ content }: Frame): PixelImage => {
  if (content.type !== 'pixels') {
    throw new Error('not in memory');
  }
  return content.pixels;
};

type Colour = readonly [number, number, number];

/** Changes a page's pixels. Positions in millimetres. */
export type Painter = (at: Point, colour: Colour) => Colour;

export const repaint = (
  image: PixelImage,
  scale: number,
  paint: Painter,
): PixelImage => {
  const { width, height } = image;
  const data = new Uint8ClampedArray(image.data);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const at = { x: (x + 0.5) / scale, y: (y + 0.5) / scale };
      data.set(paint(at, [data[i], data[i + 1], data[i + 2]]), i);
    }
  }
  return { format: 'rgba8', width, height, data };
};

export const isInside = ({ x, y }: Point, area: Rect): boolean =>
  x >= area.x &&
  x < area.x + area.width &&
  y >= area.y &&
  y < area.y + area.height;

/** Light as a factor, by position on the page in millimetres. */
export type Light = (at: Point) => Colour;

/** A soft shadow over the lower right half: 1 in the light, `depth` in the shadow. */
export const softShadow =
  (depth: number, softness = 25): Light =>
  ({ x, y }) => {
    const across = (x * 0.8 + y * 0.6 - 200) / softness;
    const share = 1 / (1 + Math.exp(-across * 4));
    const level = 1 - (1 - depth) * share;
    // Daylight shadows are slightly blue.
    return [level, level * (1 + 0.03 * share), level * (1 + 0.08 * share)];
  };

export interface SceneOptions extends Partial<
  Omit<BurstOptions, 'page' | 'imageSize'>
> {
  readonly document: FictionalDocument;
  readonly paint?: Painter;
  readonly light?: Light;
  readonly imageSize?: Size;
}

export interface Scene {
  readonly frame: Frame;
  readonly quad: Quad;
  readonly focalLength: number;
  readonly size: Size;
}

/** Draws a document and photographs it. */
export const photograph = ({
  document,
  paint,
  light,
  imageSize = { width: 1440, height: 1920 },
  ...options
}: SceneOptions): Scene => {
  const scale = (1.5 * imageSize.height) / 297;
  const drawn = drawDocument(document, scale);
  const burst = createBurst({
    seed: 1,
    frameCount: 1,
    coverage: 0.92,
    ...options,
    imageSize,
    page: {
      image: paint ? repaint(drawn, scale, paint) : drawn,
      size: document.size,
    },
  });
  const { quad, tableToFrame } = burst.truth[0];
  const toTable = invertHomography(tableToFrame);
  if (!quad || !toTable) {
    throw new Error('no page');
  }
  const pixels = burst.render(0);
  if (light) {
    const { data, width } = pixels;
    for (let i = 0; i < width * pixels.height; i++) {
      const p = applyHomography(toTable, {
        x: (i % width) + 0.5,
        y: Math.floor(i / width) + 0.5,
      });
      const factors = light({
        x: p.x + document.size.width / 2,
        y: p.y + document.size.height / 2,
      });
      factors.forEach((factor, c) => {
        data[i * 4 + c] =
          255 * toEncoded(toLinear(data[i * 4 + c] / 255) * factor);
      });
    }
  }
  return {
    frame: createFrame({ type: 'pixels', pixels }),
    quad,
    focalLength: burst.focalLength,
    size: document.size,
  };
};

/** Mean colour (0 to 255) of an area given in millimetres. */
export const meanColour = (
  { width, height, data }: PixelImage,
  size: Size,
  area: Rect,
): Colour => {
  const [sx, sy] = [width / size.width, height / size.height];
  const sum = [0, 0, 0];
  let count = 0;
  for (let y = Math.ceil(area.y * sy); y < (area.y + area.height) * sy; y++) {
    for (let x = Math.ceil(area.x * sx); x < (area.x + area.width) * sx; x++) {
      const i = (y * width + x) * 4;
      sum[0] += data[i];
      sum[1] += data[i + 1];
      sum[2] += data[i + 2];
      count++;
    }
  }
  return [sum[0] / count, sum[1] / count, sum[2] / count];
};

const block = (
  x: number,
  y: number,
  width: number,
  height: number,
  colour: Colour,
): BlockItem => ({ x, y, width, height, colour });

const line = (
  text: string,
  x: number,
  baseline: number,
  size: number,
): TextItem => ({
  text,
  x,
  baseline,
  size,
  isBold: false,
  align: 'left',
});

const FAINT_WORDS = 'Faint print about snails, 1,284 of them, in 36 bottles.';

/** Areas of the test page, in millimetres. */
export const AREAS = {
  greyField: { x: 20, y: 60, width: 80, height: 30 },
  lightGreyField: { x: 110, y: 60, width: 80, height: 30 },
  blue: { x: 20, y: 100, width: 50, height: 30 },
  yellow: { x: 80, y: 100, width: 50, height: 30 },
  red: { x: 140, y: 100, width: 50, height: 30 },
  photo: { x: 20, y: 140, width: 80, height: 55 },
  faint: { x: 20, y: 205, width: 170, height: 40 },
} as const satisfies Record<string, Rect>;

export const COLOURS = {
  greyField: [205, 205, 205],
  lightGreyField: [234, 234, 234],
  blue: [120, 160, 220],
  yellow: [250, 225, 110],
  red: [205, 80, 80],
} as const satisfies Record<string, Colour>;

/** A page with everything that evening out the light could destroy. */
export const testPage: FictionalDocument = {
  ...createDocument('letter', 3),
  size: { width: 210, height: 297 },
  blocks: [
    block(0, 0, 210, 9, [38, 84, 160]),
    ...(['greyField', 'lightGreyField', 'blue', 'yellow', 'red'] as const).map(
      (name) => ({ ...AREAS[name], colour: COLOURS[name] }),
    ),
    block(20, 52, 170, 0.3, [28, 30, 36]),
  ],
  texts: [
    { ...line('Snail & Lighthouse Survey', 20, 28, 8), isBold: true },
    line(
      'The snail umbrella you ordered will arrive on a Thursday.',
      20,
      38,
      3.9,
    ),
    line(
      'Your reference number is written on the back of the moon.',
      20,
      45,
      3.9,
    ),
    line('Teapots: 407', 24, 72, 5),
    line('Buttons: 1,284', 114, 72, 5),
    line('Blue', 24, 112, 5),
    line('Yellow', 84, 112, 5),
    line('Red', 144, 112, 5),
    ...[0, 1, 2, 3, 4, 5].map((i) =>
      line('Paper boats, none of them seaworthy.', 110, 146 + i * 7, 3.6),
    ),
    ...[0, 1, 2, 3, 4].map((i) => line(FAINT_WORDS, 20, 212 + i * 7, 3.2)),
    line('This page is not valid anywhere.', 20, 280, 2.6),
  ],
};

/** Makes the faint lines faint and paints a "photo": sky, a hill and a sun. */
export const paintTestPage: Painter = (at, colour) => {
  if (isInside(at, AREAS.faint)) {
    // 18 % of the contrast of the other print.
    return [0, 1, 2].map((c) => {
      const paper = [250, 249, 246][c];
      return paper + (colour[c] - paper) * 0.18;
    }) as unknown as Colour;
  }
  if (!isInside(at, AREAS.photo)) {
    return colour;
  }
  const { x, y, width, height } = AREAS.photo;
  const [u, v] = [(at.x - x) / width, (at.y - y) / height];
  if (Math.hypot(u - 0.75, (v - 0.25) * 0.7) < 0.08) {
    return [250, 220, 130];
  }
  const hill = 0.6 + 0.15 * Math.sin(u * 7);
  return v > hill
    ? [60 + 40 * (v - hill), 110 - 80 * (v - hill), 55]
    : [110 + 90 * v, 150 + 60 * v, 205 + 25 * v];
};
