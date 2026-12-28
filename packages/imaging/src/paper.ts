import type { Size } from '@stillscan/core';
import type { LinearColour } from './colour';
import {
  fillDarkDetails,
  findRegions,
  relativeMaterial,
  type Planes,
  type Regions,
} from './regions';
import { blur, fillGaps } from './smooth-fill';

/**
 * A page scaled down to a few hundred pixels, in linear light. Four values per
 * pixel: the mean colour, and the luminance of the darkest original pixel.
 */
export interface PageThumbnail extends Size {
  readonly data: Float32Array;
}

/** What the paper looks like, print left out. */
export interface PaperAnalysis {
  /** Colour of the blank paper at every pixel of the thumbnail: the light that falls on it. */
  readonly light: Planes;
  /** Colour of the paper where it is well lit. */
  readonly paper: LinearColour;
  /** Luminance of the darkest print as a share of the paper's, 0 to 1. */
  readonly ink: number;
}

/** Half the width of dark details that count as print on paper, in thumbnail pixels: about 1.2 mm on A4. */
const DETAIL_RADIUS = 2;

/**
 * A change of the brightness (natural logarithm) that counts as the edge of a
 * print, over 2.3 mm on A4 and on top of a steady slope.
 */
const EDGE = 0.06;

/** Regions whose material differs less than this (natural logarithm) are the same paper. */
const SAME_MATERIAL = 0.07;

/** Paper is the brightest material that covers at least this share of the page. */
const MIN_PAPER_SHARE = 0.05;

/** Share of each side that is left out when looking for ink, because the table may show there. */
const BORDER = 0.015;

const DARKEST = 1e-3;

const mean = (values: readonly number[]): number =>
  values.reduce((sum, v) => sum + v, 0) / values.length;

/** The value that would be at this place if the values were sorted. Much faster than sorting. Changes their order. */
const nthSmallest = (values: Float32Array, n: number): number => {
  let [low, high] = [0, values.length - 1];
  while (low < high) {
    const pivot = values[(low + high) >> 1];
    let [i, j] = [low, high];
    while (i <= j) {
      while (values[i] < pivot) i++;
      while (values[j] > pivot) j--;
      if (i <= j) {
        const swapped = values[i];
        values[i++] = values[j];
        values[j--] = swapped;
      }
    }
    if (n <= j) {
      high = j;
    } else if (n >= i) {
      low = i;
    } else {
      break;
    }
  }
  return values[n];
};

/** The regions that show the light, each with its brightness compared to blank paper. */
interface LitRegions {
  readonly isPaper: ReadonlySet<number>;
  readonly offsets: ReadonlyMap<number, readonly number[]>;
}

/**
 * Finds the regions that are blank paper, and the printed fields that are even
 * enough to show the light too. The rest is print or photos.
 */
const findLitRegions = (
  planes: Planes,
  regions: Regions,
): LitRegions | undefined => {
  const known = relativeMaterial(planes, regions)
    .flatMap((material, region) =>
      material ? [{ region, ...material, area: regions.areas[region] }] : [],
    )
    .sort((a, b) => mean(b.offset) - mean(a.offset));
  const isSame = (a: readonly number[], b: readonly number[]): boolean =>
    a.every((v, c) => Math.abs(v - b[c]) < SAME_MATERIAL);
  const needed = MIN_PAPER_SHARE * regions.labels.length;
  for (const { offset } of known.slice(0, 200)) {
    const alike = known.filter((other) => isSame(other.offset, offset));
    if (alike.reduce((sum, { area }) => sum + area, 0) >= needed) {
      // Go by the largest of them, so that a bright speck does not set the level.
      const main = alike.reduce((a, b) => (b.area > a.area ? b : a));
      const paper = known.filter((other) => isSame(other.offset, main.offset));
      const isPaper = new Set(paper.map(({ region }) => region));
      return {
        isPaper,
        offsets: new Map(
          known
            .filter(({ region, isEven }) => isEven || isPaper.has(region))
            .map((lit) => [
              lit.region,
              lit.offset.map((v, c) => v - main.offset[c]),
            ]),
        ),
      };
    }
  }
  return undefined;
};

/** The light where it can be seen directly, and the weight of every pixel: 1 there, else 0. */
const litPart = (
  { width, height, channels }: Planes,
  labels: Int32Array,
  regionCount: number,
  { offsets }: LitRegions,
): readonly [light: Planes, weights: Float32Array] => {
  const isLit = new Uint8Array(regionCount);
  offsets.forEach((_, region) => (isLit[region] = 1));
  const weights = new Float32Array(labels.length);
  for (let i = 0; i < labels.length; i++) {
    // An edge has the label -1.
    weights[i] = labels[i] >= 0 ? isLit[labels[i]] : 0;
  }
  return [
    {
      width,
      height,
      channels: channels.map((plane, c) => {
        const steps = new Float64Array(regionCount);
        offsets.forEach((offset, region) => (steps[region] = offset[c]));
        const light = new Float32Array(plane.length);
        for (let i = 0; i < plane.length; i++) {
          light[i] = plane[i] - (labels[i] >= 0 ? steps[labels[i]] : 0);
        }
        return light;
      }),
    },
    weights,
  ];
};

/** Mean colour of the well-lit paper: close to the brightest, without outliers. */
const wellLitColour = (
  { channels: [r, g, b] }: Planes,
  isPaper: Uint8Array,
): LinearColour => {
  const brightness = new Float32Array(isPaper.length);
  let paperCount = 0;
  for (let i = 0; i < isPaper.length; i++) {
    if (isPaper[i]) {
      brightness[paperCount++] = r[i] + g[i] + b[i];
    }
  }
  const values = brightness.subarray(0, paperCount);
  const low = nthSmallest(values, Math.floor(0.85 * (paperCount - 1)));
  const high = nthSmallest(values, Math.floor(0.97 * (paperCount - 1)));
  let [red, green, blue, count] = [0, 0, 0, 0];
  for (let i = 0; i < isPaper.length; i++) {
    const value = Math.fround(r[i] + g[i] + b[i]);
    if (isPaper[i] && value >= low && value <= high) {
      red += r[i];
      green += g[i];
      blue += b[i];
      count++;
    }
  }
  return [
    Math.exp(red / count),
    Math.exp(green / count),
    Math.exp(blue / count),
  ];
};

const findInk = (
  { width, height, data }: PageThumbnail,
  { channels: [r, g, b] }: Planes,
): number => {
  const [left, top] = [Math.ceil(width * BORDER), Math.ceil(height * BORDER)];
  const [columns, rows] = [width - 2 * left, height - 2 * top];
  if (columns <= 0 || rows <= 0) {
    return 1;
  }
  const shares = new Float32Array(columns * rows);
  let count = 0;
  for (let y = top; y < height - top; y++) {
    for (let x = left; x < width - left; x++) {
      const i = y * width + x;
      shares[count++] =
        data[i * 4 + 3] / (0.2126 * r[i] + 0.7152 * g[i] + 0.0722 * b[i]);
    }
  }
  return Math.min(nthSmallest(shares, Math.floor(0.002 * count)), 1);
};

/**
 * Finds the light on a page: how bright blank paper is, or would be, at every
 * spot.
 *
 * Light and print are told apart by their edges. Print, coloured fields and
 * photos start abruptly, a soft shadow does not. The page is split along its
 * sharp edges. Blank paper shows the light directly, and so do even fields once
 * the step at their border is taken off. The light between them is filled in. So a grey field stays grey, also in a shadow. A shadow
 * with a hard edge looks like print and stays as it is.
 *
 * @param smoothing - Standard deviation of the smoothing, in thumbnail pixels.
 */
export const analysePaper = (
  thumbnail: PageThumbnail,
  smoothing: number,
): PaperAnalysis => {
  const { width, height, data } = thumbnail;
  const planes: Planes = {
    width,
    height,
    channels: [0, 1, 2].map((c) => {
      const plane = new Float32Array(width * height);
      for (let i = 0; i < plane.length; i++) {
        plane[i] = Math.log(Math.max(data[i * 4 + c], DARKEST));
      }
      return plane;
    }),
  };
  const filled = fillDarkDetails(planes, DETAIL_RADIUS);
  const regions = findRegions(filled, EDGE);
  const lit = findLitRegions(filled, regions);
  const { labels, areas } = regions;
  const isPaper = new Uint8Array(labels.length);
  for (let i = 0; i < labels.length; i++) {
    isPaper[i] = !lit || lit.isPaper.has(labels[i]) ? 1 : 0;
  }
  const paper = wellLitColour(filled, isPaper);
  // Without any blank paper there is nothing to go by, so the light counts as even.
  const logLight = lit
    ? blur(fillGaps(...litPart(filled, labels, areas.length, lit)), smoothing)
        .channels
    : paper.map((v) => new Float32Array(width * height).fill(Math.log(v)));
  const light: Planes = {
    width,
    height,
    channels: logLight.map((plane) => {
      const linear = new Float32Array(plane.length);
      for (let i = 0; i < plane.length; i++) {
        linear[i] = Math.exp(plane[i]);
      }
      return linear;
    }),
  };
  return { light, paper, ink: findInk(thumbnail, light) };
};
