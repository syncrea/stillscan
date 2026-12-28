import {
  orderCorners,
  quadFromPoints,
  isValidQuad,
  type Detection,
  type ModelInput,
  type Point,
  type QuadPoints,
  type Size,
} from '@stillscan/core';
import { placeFrame } from './preprocess';

/** Four maps behind each other: top left, top right, bottom right, bottom left. */
export interface Heatmaps extends Size {
  readonly data: ArrayLike<number>;
}

/** The place a heatmap points at. */
export interface Blob {
  /** In heatmap pixels, with (0.5, 0.5) as the centre of the first one. */
  readonly centre: Point;
  /** Highest value. */
  readonly peak: number;
}

/**
 * Finds the largest connected area at or above the threshold. Its centre is
 * weighted by the values, which makes it finer than a heatmap pixel.
 *
 * @param offset - Where the map starts in `data`.
 */
export const findBlob = (
  { data, width, height }: Heatmaps,
  offset: number,
  threshold: number,
): Blob | undefined => {
  const isVisited = new Uint8Array(width * height);
  const open: number[] = [];
  let largest = 0;
  let blob: Blob | undefined;
  for (let start = 0; start < isVisited.length; start++) {
    if (isVisited[start] || !(data[offset + start] >= threshold)) {
      continue;
    }
    let [count, sum, sumX, sumY, peak] = [0, 0, 0, 0, 0];
    isVisited[start] = 1;
    open.push(start);
    for (let i = open.pop(); i !== undefined; i = open.pop()) {
      const value = data[offset + i];
      const x = i % width;
      const y = (i - x) / width;
      // Counted from the threshold, so pixels that just make it hardly pull.
      const weight = value - threshold + 1e-6;
      count++;
      sum += weight;
      sumX += weight * (x + 0.5);
      sumY += weight * (y + 0.5);
      peak = Math.max(peak, value);
      const [right, bottom] = [
        Math.min(x + 1, width - 1),
        Math.min(y + 1, height - 1),
      ];
      for (let ny = Math.max(y - 1, 0); ny <= bottom; ny++) {
        for (let nx = Math.max(x - 1, 0); nx <= right; nx++) {
          const next = ny * width + nx;
          if (!isVisited[next] && data[offset + next] >= threshold) {
            isVisited[next] = 1;
            open.push(next);
          }
        }
      }
    }
    if (count > largest) {
      largest = count;
      blob = { centre: { x: sumX / sum, y: sumY / sum }, peak };
    }
  }
  return blob;
};

export interface DecodeOptions {
  readonly threshold: number;
  readonly frame: Size;
  readonly input: Pick<ModelInput, 'width' | 'height' | 'resize'>;
  /** What the model says about whether there is a page, if it does. */
  readonly presence?: { readonly value: number; readonly threshold: number };
}

/**
 * Turns heatmaps into the page's corners in frame pixels. The confidence is
 * the weakest of the four peaks and the presence, because one wrong corner
 * spoils the page.
 */
export const decodeHeatmaps = (
  heatmaps: Heatmaps,
  { threshold, frame, input, presence }: DecodeOptions,
): Detection => {
  if (presence && !(presence.value >= presence.threshold)) {
    return { found: false };
  }
  const area = heatmaps.width * heatmaps.height;
  const blobs = [0, 1, 2, 3].flatMap(
    (corner) => findBlob(heatmaps, corner * area, threshold) ?? [],
  );
  if (blobs.length < 4) {
    return { found: false };
  }
  const placement = placeFrame(frame, input);
  const toFrame = ({ centre }: Blob): Point => ({
    x:
      (((centre.x / heatmaps.width) * input.width - placement.x) /
        placement.width) *
      frame.width,
    y:
      (((centre.y / heatmaps.height) * input.height - placement.y) /
        placement.height) *
      frame.height,
  });
  const points = blobs.map(toFrame) as unknown as QuadPoints;
  // Checked in the model's own order: corners that cross are a wrong guess,
  // and sorting them first would hide that.
  if (!isValidQuad(quadFromPoints(points))) {
    return { found: false };
  }
  const confidence = Math.min(
    1,
    ...blobs.map(({ peak }) => peak),
    presence?.value ?? 1,
  );
  // A model names corners by its training, for example by how the text runs.
  return { found: true, quad: orderCorners(points), confidence };
};
