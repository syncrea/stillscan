import type { Luma } from './luma';

/** The same picture again and again at half the size. Level 0 is the largest. */
export type Pyramid = readonly Luma[];

/** Smallest side a level may have. */
const MIN_SIDE = 20;
const MAX_LEVELS = 6;

/**
 * Half the size with the weights 1 3 3 1. They are even around the middle of
 * the new pixel, so a point's position is simply divided by two.
 */
const halve = ({ width, height, data }: Luma): Luma => {
  const halfWidth = width >> 1;
  const halfHeight = height >> 1;
  const output = new Uint16Array(halfWidth * halfHeight);
  const sums = new Float32Array(width);
  for (let y = 0; y < halfHeight; y++) {
    const row1 = 2 * y * width;
    const row0 = Math.max(2 * y - 1, 0) * width;
    const row2 = row1 + width;
    const row3 = Math.min(2 * y + 2, height - 1) * width;
    for (let x = 0; x < width; x++) {
      sums[x] =
        data[row0 + x] + 3 * (data[row1 + x] + data[row2 + x]) + data[row3 + x];
    }
    const out = y * halfWidth;
    for (let x = 0; x < halfWidth; x++) {
      const i = 2 * x;
      output[out + x] =
        (sums[i > 0 ? i - 1 : 0] +
          3 * (sums[i] + sums[i + 1]) +
          sums[i + 2 < width ? i + 2 : width - 1]) /
        64;
    }
  }
  return { width: halfWidth, height: halfHeight, data: output };
};

/** Builds all sizes of a picture. */
export const buildPyramid = (luma: Luma): Pyramid => {
  const levels: Luma[] = [luma];
  for (;;) {
    const last = levels[levels.length - 1];
    if (
      levels.length === MAX_LEVELS ||
      Math.min(last.width, last.height) < 2 * MIN_SIDE
    ) {
      return levels;
    }
    levels.push(halve(last));
  }
};
