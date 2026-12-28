import type { Frame, Quad } from '@stillscan/core';
import { fromHalfFloat } from '@stillscan/graphics';
import { createLumaReader } from './luma';
import { measureEdgeSharpness } from './sharpness';

/** Numbers about a picture whose clean version is known. All in percent. */
export interface Quality {
  /** Deviation from the clean page where that is blank, of the full brightness range. */
  readonly noise: number;
  /** Edge sharpness, of the clean page's. */
  readonly sharpness: number;
  /** Deviation from the clean page everywhere, of the full brightness range. */
  readonly error: number;
}

const greenOf = (frame: Frame): Float32Array => {
  const { content } = frame;
  if (content.type !== 'pixels') {
    throw new Error('expected pixels');
  }
  const { data, format } = content.pixels;
  return Float32Array.from({ length: data.length / 4 }, (_, i) =>
    format === 'rgba8' ? data[i * 4 + 1] / 255 : fromHalfFloat(data[i * 4 + 1]),
  );
};

/** Compares a picture with a clean one of the same pose, inside an upright area well inside the page. */
export const measureQuality = (
  picture: Frame,
  clean: Frame,
  quad: Quad,
): Quality => {
  const read = createLumaReader();
  const [a, b] = [greenOf(picture), greenOf(clean)];
  const { width } = clean;
  const left = Math.ceil(Math.max(quad.topLeft.x, quad.bottomLeft.x)) + 20;
  const right = Math.floor(Math.min(quad.topRight.x, quad.bottomRight.x)) - 20;
  const top = Math.ceil(Math.max(quad.topLeft.y, quad.topRight.y)) + 20;
  const bottom =
    Math.floor(Math.min(quad.bottomLeft.y, quad.bottomRight.y)) - 20;
  // A different exposure is not an error, so both are compared at the same brightness.
  let [sumA, sumB] = [0, 0];
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      sumA += a[y * width + x];
      sumB += b[y * width + x];
    }
  }
  const gain = sumB / sumA;
  let [all, count, blank, blankCount] = [0, 0, 0, 0];
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = y * width + x;
      const off = (a[i] * gain - b[i]) ** 2;
      all += off;
      count++;
      const slope = Math.max(
        ...[-5, 5, -5 * width, 5 * width].map((o) => Math.abs(b[i + o] - b[i])),
      );
      if (slope < 0.02) {
        blank += off;
        blankCount++;
      }
    }
  }
  return {
    noise: 100 * Math.sqrt(blank / blankCount),
    error: 100 * Math.sqrt(all / count),
    sharpness:
      (100 * measureEdgeSharpness(read, picture, quad).sharpness) /
      measureEdgeSharpness(read, clean, quad).sharpness,
  };
};
