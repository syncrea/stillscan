import {
  drawFrame,
  type DrawableContent,
  type Frame,
  type ModelInput,
  type PixelImage,
  type Rect,
  type Size,
} from '@stillscan/core';
import { fromHalfFloat, toHalfFloat } from '@stillscan/graphics';

/** Where the whole frame lands in the model's input, in input pixels. */
export const placeFrame = (
  frame: Size,
  { width, height, resize }: Pick<ModelInput, 'width' | 'height' | 'resize'>,
): Rect => {
  if (resize === 'stretch') {
    return { x: 0, y: 0, width, height };
  }
  const scale = Math.min(width / frame.width, height / frame.height);
  // Whole pixels, so the picture has no half-black border.
  const placed = {
    width: Math.max(1, Math.round(frame.width * scale)),
    height: Math.max(1, Math.round(frame.height * scale)),
  };
  return {
    x: Math.floor((width - placed.width) / 2),
    y: Math.floor((height - placed.height) / 2),
    ...placed,
  };
};

/** Which source pixels a target pixel covers, and how much of each. */
const coverage = (
  source: number,
  target: number,
): readonly { readonly first: number; readonly weights: Float32Array }[] =>
  Array.from({ length: target }, (_, i) => {
    const start = (i * source) / target;
    const end = ((i + 1) * source) / target;
    const first = Math.floor(start);
    const count = Math.max(1, Math.min(source, Math.ceil(end)) - first);
    return {
      first,
      weights: Float32Array.from(
        { length: count },
        (_, k) =>
          (Math.min(end, first + k + 1) - Math.max(start, first + k)) /
          (end - start),
      ),
    };
  });

let halfFloats: Float32Array | undefined;

/** Every half float as a value from 0 to 255. */
const halfFloatTable = (): Float32Array =>
  (halfFloats ??= Float32Array.from(
    { length: 1 << 16 },
    (_, bits) => fromHalfFloat(bits) * 255,
  ));

/**
 * Shrinks pixels in memory by averaging what each target pixel covers, so
 * thin lines do not flicker. Returns RGBA with values from 0 to 255.
 */
export const shrinkPixels = (
  { data, format, width: sourceWidth, height: sourceHeight }: PixelImage,
  { width, height }: Size,
): Float32Array => {
  const result = new Float32Array(width * height * 4);
  const columns = coverage(sourceWidth, width);
  const table = format === 'rgba16f' ? halfFloatTable() : undefined;
  coverage(sourceHeight, height).forEach(({ first, weights }, y) => {
    weights.forEach((rowWeight, k) => {
      const row = (first + k) * sourceWidth;
      for (let x = 0; x < width; x++) {
        const column = columns[x];
        const o = (y * width + x) * 4;
        for (let j = 0; j < column.weights.length; j++) {
          const weight = rowWeight * column.weights[j];
          const i = (row + column.first + j) * 4;
          for (let c = 0; c < 3; c++) {
            const value = data[i + c];
            result[o + c] += weight * (table ? table[value] : value);
          }
        }
      }
    });
  });
  return result;
};

let canvas: OffscreenCanvas | undefined;

/** Lets the browser shrink a camera frame or bitmap. Returns RGBA, or nothing without a 2D canvas. */
const drawShrunk = (
  source: Size & { readonly content: DrawableContent },
  { width, height }: Size,
): Uint8ClampedArray | undefined => {
  canvas ??= new OffscreenCanvas(width, height);
  // On the CPU: reading back from the GPU was slower on the measured phone.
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
    source,
    { x: 0, y: 0, width: source.width, height: source.height },
    { width, height },
  );
  return context.getImageData(0, 0, width, height).data;
};

const shrinkFrame = (
  { content, width, height }: Frame,
  size: Size,
): ArrayLike<number> | undefined =>
  content.type === 'pixels'
    ? shrinkPixels(content.pixels, size)
    : drawShrunk({ content, width, height }, size);

/** Turns a picture into the numbers a model expects. What the picture does not cover is black. */
export const pixelsToInput = (
  rgba: ArrayLike<number>,
  placement: Rect,
  {
    width,
    height,
    layout,
    channelOrder,
    dataType,
    scale,
    mean = [0, 0, 0],
    deviation = [1, 1, 1],
  }: ModelInput,
): Float32Array | Uint16Array => {
  const area = width * height;
  const values = new Float32Array(area * 3);
  for (let c = 0; c < 3; c++) {
    const source = channelOrder === 'rgb' ? c : 2 - c;
    const [start, step] = layout === 'nchw' ? [c * area, 1] : [c, 3];
    const black = (0 - mean[c]) / deviation[c];
    for (let i = 0; i < area; i++) {
      values[start + i * step] = black;
    }
    for (let y = 0; y < placement.height; y++) {
      for (let x = 0; x < placement.width; x++) {
        const value = rgba[(y * placement.width + x) * 4 + source];
        const i = (y + placement.y) * width + x + placement.x;
        values[start + i * step] = (value * scale - mean[c]) / deviation[c];
      }
    }
  }
  return dataType === 'float16'
    ? Uint16Array.from(values, toHalfFloat)
    : values;
};

/** Reads a borrowed frame as model input, or nothing when the browser has no 2D canvas. */
export const frameToInput = (
  frame: Frame,
  input: ModelInput,
): Float32Array | Uint16Array | undefined => {
  const placement = placeFrame(frame, input);
  const rgba = shrinkFrame(frame, placement);
  return rgba && pixelsToInput(rgba, placement, input);
};
