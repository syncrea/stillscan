import type { Size } from '@stillscan/core';
import { luminance, type LinearColour } from './colour';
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

/** Mean colour of the well-lit paper: close to the brightest, without outliers. */
const wellLitColour = (
  planes: Planes,
  isPaper: (pixel: number) => boolean,
): LinearColour => {
  const [r, g, b] = planes.channels;
  const brightness = Float32Array.from(r, (_, i) => r[i] + g[i] + b[i]);
  const sorted = brightness.filter((_, i) => isPaper(i)).sort();
  const low = sorted[Math.floor(0.85 * (sorted.length - 1))];
  const high = sorted[Math.floor(0.97 * (sorted.length - 1))];
  const sums = [0, 0, 0];
  let count = 0;
  brightness.forEach((value, i) => {
    if (isPaper(i) && value >= low && value <= high) {
      planes.channels.forEach((plane, c) => (sums[c] += plane[i]));
      count++;
    }
  });
  const level = (c: number): number => Math.exp(sums[c] / count);
  return [level(0), level(1), level(2)];
};

const findInk = (
  { width, height, data }: PageThumbnail,
  light: Planes,
): number => {
  const [r, g, b] = light.channels;
  const [left, top] = [Math.ceil(width * BORDER), Math.ceil(height * BORDER)];
  const shares: number[] = [];
  for (let y = top; y < height - top; y++) {
    for (let x = left; x < width - left; x++) {
      const i = y * width + x;
      shares.push(data[i * 4 + 3] / luminance([r[i], g[i], b[i]]));
    }
  }
  const sorted = Float32Array.from(shares).sort();
  return Math.min(sorted[Math.floor(0.002 * sorted.length)] ?? 1, 1);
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
    channels: [0, 1, 2].map((c) =>
      Float32Array.from({ length: width * height }, (_, i) =>
        Math.log(Math.max(data[i * 4 + c], DARKEST)),
      ),
    ),
  };
  const filled = fillDarkDetails(planes, DETAIL_RADIUS);
  const regions = findRegions(filled, EDGE);
  const lit = findLitRegions(filled, regions);
  const isPaper = (pixel: number): boolean =>
    !lit || lit.isPaper.has(regions.labels[pixel]);
  const paper = wellLitColour(filled, isPaper);
  // Without any blank paper there is nothing to go by, so the light counts as even.
  const logLight = lit
    ? blur(
        fillGaps(
          {
            width,
            height,
            channels: filled.channels.map((plane, c) =>
              plane.map(
                (v, i) => v - (lit.offsets.get(regions.labels[i])?.[c] ?? 0),
              ),
            ),
          },
          Float32Array.from(regions.labels, (label) =>
            lit.offsets.has(label) ? 1 : 0,
          ),
        ),
        smoothing,
      ).channels
    : paper.map((v) => new Float32Array(width * height).fill(Math.log(v)));
  const light: Planes = {
    width,
    height,
    channels: logLight.map((plane) => plane.map(Math.exp)),
  };
  return { light, paper, ink: findInk(thumbnail, light) };
};
