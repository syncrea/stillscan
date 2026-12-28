import {
  mapQuad,
  quadBounds,
  quadFromSize,
  quadToPoints,
  type Frame,
  type Point,
  type Quad,
  type Rect,
  type Size,
} from '@stillscan/core';
import { LUMA_WHITE, type Luma, type LumaReader } from './luma';
import { profilePage, type PageProfiles } from './movement';

export interface SharpnessReading {
  /** Strength of the edges relative to the brightness. Noise adds next to nothing. */
  readonly sharpness: number;
  /** Mean brightness, 0 to 1. */
  readonly brightness: number;
}

export interface SampledReading extends SharpnessReading {
  /** Standard deviation on blank paper as a share of its brightness. Left out when there is no room to measure it. */
  readonly noise?: number;
  /** For finding out how far the page moves until the next frame. */
  readonly profiles: PageProfiles;
}

/** Side of the squares the picture is judged in, in pixels. */
const BLOCK = 32;

/** The page's border and the desk stay out, also when the hand moves a little. */
const INSET = 0.03;

/** Pixels the quick measure looks at. A phone reads this many in about 30 ms. */
const SAMPLED_PIXELS = 700_000;

/** Share of blocks that are taken to show blank paper, and with it only noise. */
const QUIET_SHARE = 0.1;

/** The quietest blocks of these are taken for blank paper when the noise is measured. */
const PAPER_SHARE = 0.25;

/** Steps have to stand out of the noise by three standard deviations to count, which is nine times its energy. */
const NOISE_GATE = 9;

/**
 * Limit for that, in mean energies. On a page without blank spots the
 * quietest blocks show writing, not noise. Edges are rare and strong, so even
 * then they stand far above the mean.
 */
const MAX_GATE = 4;

const insetQuad = (quad: Quad): Quad => {
  const points = quadToPoints(quad);
  const cx = points.reduce((sum, { x }) => sum + x, 0) / 4;
  const cy = points.reduce((sum, { y }) => sum + y, 0) / 4;
  return mapQuad(quad, ({ x, y }) => ({
    x: x + (cx - x) * INSET * 2,
    y: y + (cy - y) * INSET * 2,
  }));
};

/** Whole pixels around a quad, inside the picture. */
export const boundsInside = (quad: Quad, { width, height }: Size): Rect => {
  const bounds = quadBounds(quad);
  const x = Math.min(Math.max(Math.floor(bounds.x), 0), width - 1);
  const y = Math.min(Math.max(Math.floor(bounds.y), 0), height - 1);
  const right = Math.min(Math.ceil(bounds.x + bounds.width), width);
  const bottom = Math.min(Math.ceil(bounds.y + bounds.height), height);
  return {
    x,
    y,
    width: Math.max(right - x, 1),
    height: Math.max(bottom - y, 1),
  };
};

/** Tells for a point whether it lies in a clockwise convex quad. */
export const insideTest = (quad: Quad): ((x: number, y: number) => boolean) => {
  const points = quadToPoints(quad);
  const edges = points.map((a: Point, i) => {
    const b = points[(i + 1) % 4];
    return { x: a.x, y: a.y, dx: b.x - a.x, dy: b.y - a.y };
  });
  return (x, y) =>
    edges.every((edge) => edge.dx * (y - edge.y) - edge.dy * (x - edge.x) >= 0);
};

/** Edge energy and brightness of many small blocks. */
interface Blocks {
  readonly energies: number[];
  readonly brightness: number[];
  /** Index of each block's first pixel. */
  readonly corners: number[];
}

const mean = (values: readonly number[]): number =>
  values.length === 0
    ? 0
    : values.reduce((sum, value) => sum + value, 0) / values.length;

/** What the quietest blocks still show is noise, so it does not count. */
const noiseFloor = (energies: readonly number[]): number => {
  const sorted = [...energies].sort((a, b) => a - b);
  return Math.max(sorted[Math.floor(sorted.length * QUIET_SHARE)] ?? 0, 0);
};

const summarize = (
  energy: number,
  brightness: readonly number[],
): SharpnessReading => {
  const light = mean(brightness);
  return {
    sharpness: light > 0 ? Math.sqrt(Math.max(energy, 0)) / light : 0,
    brightness: light / LUMA_WHITE,
  };
};

/**
 * Energy of neighbouring pixels along the rows of a picture that is squeezed
 * across them, so every row stands for `squeeze` rows of the original.
 */
const energyAlongRows = (
  { width, height, data }: Luma,
  isInside: (x: number, row: number) => boolean,
  threshold: number,
): Blocks => {
  const energies: number[] = [];
  const brightness: number[] = [];
  const corners: number[] = [];
  const rows = Math.min(4, height);
  for (let top = 0; top + rows <= height; top += rows) {
    for (let left = 0; left + BLOCK < width; left += BLOCK) {
      if (
        !isInside(left, top) ||
        !isInside(left + BLOCK, top) ||
        !isInside(left, top + rows) ||
        !isInside(left + BLOCK, top + rows)
      ) {
        continue;
      }
      let energy = 0;
      let light = 0;
      for (let y = top; y < top + rows; y++) {
        const start = y * width + left;
        let before = data[start];
        for (let i = start + 1; i <= start + BLOCK; i++) {
          const value = data[i];
          const step = (value - before) * (value - before);
          energy += step > threshold ? step - threshold : 0;
          light += value;
          before = value;
        }
      }
      energies.push(energy / (rows * BLOCK));
      brightness.push(light / (rows * BLOCK));
      corners.push(top * width + left);
    }
  }
  return { energies, brightness, corners };
};

/** Variance along the rows of one block, each row around its own mean, and the block's brightness. */
const spreadOf = (
  { width, data }: Luma,
  left: number,
  top: number,
  rows: number,
): { readonly variance: number; readonly light: number } => {
  let squares = 0;
  let light = 0;
  for (let y = top; y < top + rows; y++) {
    const start = y * width + left;
    let sum = 0;
    let sumOfSquares = 0;
    for (let i = start; i < start + BLOCK; i++) {
      sum += data[i];
      sumOfSquares += data[i] * data[i];
    }
    squares += sumOfSquares - (sum * sum) / BLOCK;
    light += sum;
  }
  return {
    variance: squares / (rows * (BLOCK - 1)),
    light: light / (rows * BLOCK),
  };
};

/**
 * The noise on blank paper, relative to its brightness. Neighbouring pixels
 * alone would miss most of it: a phone's own noise removal leaves soft blotches
 * several pixels wide. So it is the spread over a whole block.
 */
const paperNoise = (
  lines: Luma,
  { energies, corners }: Blocks,
): number | undefined => {
  const order = energies.map((_, i) => i);
  order.sort((a, b) => energies[a] - energies[b]);
  const spreads = order
    .slice(0, Math.ceil(order.length * PAPER_SHARE))
    .map((i) =>
      spreadOf(
        lines,
        corners[i] % lines.width,
        Math.floor(corners[i] / lines.width),
        Math.min(4, lines.height),
      ),
    )
    .map(({ variance, light }) => variance / Math.max(light * light, 1))
    .sort((a, b) => a - b);
  return spreads.length > 0
    ? Math.sqrt(spreads[spreads.length >> 1])
    : undefined;
};

interface SampledBlocks extends Blocks {
  readonly noise?: number;
}

/** Finds the noise first, then counts only the steps that stand out of it. */
const aboveNoise = (
  lines: Luma,
  isInside: (x: number, row: number) => boolean,
): SampledBlocks => {
  const plain = energyAlongRows(lines, isInside, 0);
  const { energies } = plain;
  const noise = paperNoise(lines, plain);
  return {
    ...energyAlongRows(
      lines,
      isInside,
      Math.min(noiseFloor(energies) * NOISE_GATE, mean(energies) * MAX_GATE),
    ),
    ...(noise !== undefined && { noise }),
  };
};

/** Swaps rows and columns, so one loop serves both directions. */
const transpose = ({ width, height, data }: Luma): Luma => {
  const turned = new Uint16Array(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      turned[x * height + y] = data[y * width + x];
    }
  }
  return { width: height, height: width, data: turned };
};

/**
 * The quick measure, for ranking frames of one page while they arrive.
 *
 * It looks at some rows and some columns at full resolution. Shrinking the
 * picture instead would hide exactly the blur of one or two pixels that tells
 * the frames of a hand-held camera apart.
 */
export const measureSampledSharpness = (
  read: LumaReader,
  frame: Frame,
  quad: Quad = quadFromSize(frame),
): SampledReading => {
  const inner = insetQuad(quad);
  const area = boundsInside(inner, frame);
  const isInside = insideTest(inner);
  const squeeze = Math.max(1, (2 * area.width * area.height) / SAMPLED_PIXELS);
  const rowCount = Math.max(1, Math.round(area.height / squeeze));
  const columnCount = Math.max(1, Math.round(area.width / squeeze));
  const rows = read(frame, {
    area,
    width: area.width,
    height: rowCount,
    sampling: 'nearest',
  });
  const columns = read(frame, {
    area,
    width: columnCount,
    height: area.height,
    sampling: 'nearest',
  });
  const stepY = area.height / rowCount;
  const stepX = area.width / columnCount;
  const horizontal = aboveNoise(rows, (x, y) =>
    isInside(area.x + x, area.y + y * stepY),
  );
  const turned = transpose(columns);
  const vertical = aboveNoise(turned, (y, x) =>
    isInside(area.x + x * stepX, area.y + y),
  );
  const noises = [horizontal.noise, vertical.noise].filter(
    (noise) => noise !== undefined,
  );
  return {
    ...summarize(mean(horizontal.energies) + mean(vertical.energies), [
      ...horizontal.brightness,
      ...vertical.brightness,
    ]),
    // Lines across and along the light's slope differ a little; the calmer one shows the paper.
    ...(noises.length > 0 && { noise: Math.min(...noises) }),
    profiles: profilePage(frame, area, rows, turned),
  };
};

/** Pixels the careful measure looks at. More only takes longer. */
const COMPARED_PIXELS = 1_400_000;
/** Blocks by which the pattern moves per row. */
const SHIFT = 2;

/** Distance between the two places an edge is looked at, in pixels. Further apart, small print would no longer look like an edge. */
const LAG = 1;

/**
 * The careful measure, for comparing a stack with a single frame, where the
 * one has far less noise than the other.
 *
 * It multiplies the step across an edge with the same step one pixel further
 * along that edge. A real edge is there in both places, so the product is
 * positive. Noise has a random sign, so it cancels out.
 */
export const measureEdgeSharpness = (
  read: LumaReader,
  frame: Frame,
  quad: Quad = quadFromSize(frame),
): SharpnessReading => {
  const inner = insetQuad(quad);
  const area = boundsInside(inner, frame);
  const isInside = insideTest(inner);
  const { width, height, data } = read(frame, {
    area,
    width: area.width,
    height: area.height,
    sampling: 'nearest',
  });
  const energies: number[] = [];
  const brightness: number[] = [];
  const reach = BLOCK + LAG;
  // Every n-th block, shifted from row to row so that no column is left out.
  const skip = Math.ceil((width * height) / COMPARED_PIXELS);
  for (let top = 0; top + reach < height; top += BLOCK) {
    const shift = ((top / BLOCK) * SHIFT) % skip;
    for (let left = shift * BLOCK; left + reach < width; left += skip * BLOCK) {
      const [x, y] = [area.x + left, area.y + top];
      if (
        !isInside(x, y) ||
        !isInside(x + reach, y) ||
        !isInside(x, y + reach) ||
        !isInside(x + reach, y + reach)
      ) {
        continue;
      }
      let energy = 0;
      let light = 0;
      for (let row = top; row < top + BLOCK; row++) {
        const start = row * width + left;
        for (let i = start; i < start + BLOCK; i++) {
          const here = data[i];
          const below = i + LAG * width;
          const right = i + LAG;
          light += here;
          energy +=
            (data[i + 1] - here) * (data[below + 1] - data[below]) +
            (data[i + width] - here) * (data[right + width] - data[right]);
        }
      }
      energies.push(energy / (BLOCK * BLOCK));
      brightness.push(light / (BLOCK * BLOCK));
    }
  }
  // What a phone's noise removal leaves behind is not fully random any more.
  const energy = mean(energies);
  return summarize(
    energy - Math.min(noiseFloor(energies), energy / 4),
    brightness,
  );
};
