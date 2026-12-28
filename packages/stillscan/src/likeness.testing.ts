/** Test helper: how much a scanned page looks like the clean document. */
import type { PixelImage } from '@stillscan/core';

// Coarse, so that corners that are a few pixels off do not count.
const WIDTH = 140;
const HEIGHT = 198;

const toGrey = (source: CanvasImageSource): readonly number[] => {
  const context = new OffscreenCanvas(WIDTH, HEIGHT).getContext('2d', {
    willReadFrequently: true,
  });
  if (!context) {
    throw new Error('no 2D canvas');
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, WIDTH, HEIGHT);
  const { data } = context.getImageData(0, 0, WIDTH, HEIGHT);
  return Array.from(
    { length: WIDTH * HEIGHT },
    (_, i) => data[i * 4] + data[i * 4 + 1] * 2 + data[i * 4 + 2],
  );
};

/** Correlation of the brightness, both at about 17 dpi: 1 is the same, 0 is unrelated. */
export const likeness = async (
  file: Blob,
  { data, width, height }: PixelImage,
): Promise<number> => {
  const scanned = await createImageBitmap(file);
  const clean = await createImageBitmap(
    new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height),
  );
  const [a, b] = [toGrey(scanned), toGrey(clean)];
  scanned.close();
  clean.close();
  const mean = (values: readonly number[]): number =>
    values.reduce((sum, v) => sum + v, 0) / values.length;
  const [meanA, meanB] = [mean(a), mean(b)];
  let [ab, aa, bb] = [0, 0, 0];
  a.forEach((value, i) => {
    const [da, db] = [value - meanA, b[i] - meanB];
    ab += da * db;
    aa += da * da;
    bb += db * db;
  });
  return ab / Math.sqrt(aa * bb);
};
