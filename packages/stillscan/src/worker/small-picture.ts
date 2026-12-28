import {
  applyHomography,
  createFrame,
  drawFrame,
  homographyBetweenQuads,
  quadFromSize,
  type Frame,
  type PixelImage,
  type Quad,
  type Size,
} from '@stillscan/core';
import { fromHalfFloat } from '@stillscan/graphics';

/** Enough for the detector (256 to 512 pixels) and for a page's signature, and quick to go through. */
const LONG_SIDE = 640;

/** Samples per direction that are averaged for a pixel of the small picture. */
const SAMPLES = 3;

/** Points per direction where the page's brightness is taken. */
const BRIGHTNESS_POINTS = 40;

export type SmallPicture = Extract<PixelImage, { readonly format: 'rgba8' }>;

let canvas: OffscreenCanvas | undefined;
let bytes: Uint8Array | undefined;

/** The byte for every half float. */
const halfFloatBytes = (): Uint8Array =>
  (bytes ??= Uint8Array.from({ length: 1 << 16 }, (_, bits) => {
    const value = fromHalfFloat(bits);
    return value > 0 ? Math.round(Math.min(value, 1) * 255) : 0;
  }));

const shrinkPixels = (
  { data, format, width: stride, height: rows }: PixelImage,
  width: number,
  height: number,
): SmallPicture => {
  const table = format === 'rgba16f' ? halfFloatBytes() : undefined;
  const result = new Uint8ClampedArray(width * height * 4);
  const at = (i: number, count: number, size: number): number =>
    Math.min(size - 1, Math.floor(((i + 0.5) * size) / (count * SAMPLES)));
  const columns = Int32Array.from(
    { length: width * SAMPLES },
    (_, i) => at(i, width, stride) * 4,
  );
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0];
      for (let sy = 0; sy < SAMPLES; sy++) {
        const row = at(y * SAMPLES + sy, height, rows) * stride * 4;
        for (let sx = 0; sx < SAMPLES; sx++) {
          const i = row + columns[x * SAMPLES + sx];
          for (let c = 0; c < 3; c++) {
            sum[c] += table ? table[data[i + c]] : data[i + c];
          }
        }
      }
      const o = (y * width + x) * 4;
      result.set([...sum.map((v) => v / SAMPLES ** 2), 255], o);
    }
  }
  return { format: 'rgba8', width, height, data: result };
};

/** Size of the small copy. */
export const smallSize = (full: Size): Size => {
  const scale = Math.min(1, LONG_SIDE / Math.max(full.width, full.height));
  return {
    width: Math.max(1, Math.round(full.width * scale)),
    height: Math.max(1, Math.round(full.height * scale)),
  };
};

/**
 * A small copy of a borrowed frame. Everything that only looks at the whole
 * picture works on it, so that the large one is read once. Returns nothing
 * when the browser has no 2D canvas.
 */
export const shrinkFrame = (frame: Frame): SmallPicture | undefined => {
  const { width, height } = smallSize(frame);
  const { content } = frame;
  if (content.type === 'pixels') {
    return shrinkPixels(content.pixels, width, height);
  }
  canvas ??= new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', {
    alpha: false,
    willReadFrequently: true,
  });
  if (!context) {
    return undefined;
  }
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  drawFrame(
    context,
    { content, width: frame.width, height: frame.height },
    { x: 0, y: 0, width: frame.width, height: frame.height },
    { width, height },
  );
  const { data } = context.getImageData(0, 0, width, height);
  return { format: 'rgba8', width, height, data };
};

/**
 * Continues a picture beyond its edges with the pixels it ends with.
 *
 * @param by - Pixels on each side.
 */
export const padPicture = (
  { data, width, height }: SmallPicture,
  by: number,
): SmallPicture => {
  const size = { width: width + 2 * by, height: height + 2 * by };
  const from = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const to = new Uint32Array(size.width * size.height);
  for (let y = 0; y < size.height; y++) {
    const row = Math.min(Math.max(y - by, 0), height - 1) * width;
    const start = y * size.width;
    to.fill(from[row], start, start + by);
    to.set(from.subarray(row, row + width), start + by);
    to.fill(from[row + width - 1], start + by + width, start + size.width);
  }
  return { format: 'rgba8', ...size, data: new Uint8ClampedArray(to.buffer) };
};

export const toFrame = (pixels: SmallPicture): Frame =>
  createFrame({ type: 'pixels', pixels });

/** Mean brightness inside the page or any other quad, 0 to 1, sRGB-encoded. */
export const measureBrightness = (
  { data, width, height }: SmallPicture,
  quad: Quad,
): number | undefined => {
  const toPicture = homographyBetweenQuads(
    quadFromSize({ width: BRIGHTNESS_POINTS, height: BRIGHTNESS_POINTS }),
    quad,
  );
  if (!toPicture) {
    return undefined;
  }
  let sum = 0;
  let count = 0;
  // The outermost points may lie on the desk.
  for (let row = 1; row < BRIGHTNESS_POINTS - 1; row++) {
    for (let column = 1; column < BRIGHTNESS_POINTS - 1; column++) {
      const point = applyHomography(toPicture, {
        x: column + 0.5,
        y: row + 0.5,
      });
      const x = Math.floor(point.x);
      const y = Math.floor(point.y);
      if (x >= 0 && y >= 0 && x < width && y < height) {
        const i = (y * width + x) * 4;
        sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        count++;
      }
    }
  }
  return count > 0 ? sum / count / 255 : undefined;
};
