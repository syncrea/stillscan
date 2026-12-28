import {
  drawFrame,
  type CameraPlanes,
  type Frame,
  type Rect,
} from '@stillscan/core';
import { fromHalfFloat } from '@stillscan/graphics';

/** Value of white in a `Luma`: fine enough for half floats, small enough for 16 bits. */
export const LUMA_WHITE = 16320;

/** Brightness of a picture, row by row: 0 is black, `LUMA_WHITE` is white, sRGB-encoded. */
export interface Luma {
  readonly width: number;
  readonly height: number;
  readonly data: Uint16Array;
}

export interface LumaRequest {
  /** Part of the frame to read, in whole pixels. */
  readonly area: Rect;
  /** Size of the result. */
  readonly width: number;
  readonly height: number;
  /**
   * `nearest` picks single pixels. `average` is only meant for exactly half
   * the size, where it is the mean of 2 x 2 pixels in every browser.
   */
  readonly sampling: 'nearest' | 'average';
}

/** Reads brightness from borrowed frames. Keeps one canvas for frames that are not in memory. */
export type LumaReader = (frame: Frame, request: LumaRequest) => Luma;

/** Brightness steps of each half float, times four. Built on first use. */
let halfFloatSteps: Uint16Array | undefined;

const getHalfFloatSteps = (): Uint16Array => {
  halfFloatSteps ??= Uint16Array.from({ length: 1 << 16 }, (_, bits) => {
    const value = fromHalfFloat(bits);
    return value > 0 ? Math.round(Math.min(value, 1) * (LUMA_WHITE / 4)) : 0;
  });
  return halfFloatSteps;
};

/** What a byte counts for, times four, like the half floats above. */
const BYTE_STEP = LUMA_WHITE / 4 / 255;

/** Copies a part of a picture as brightness steps of a byte or a half float. */
const pickPixels = (
  source: Uint8ClampedArray | Uint16Array,
  steps: Uint16Array | undefined,
  stride: number,
  { area, width, height }: LumaRequest,
): Luma => {
  const data = new Uint16Array(width * height);
  const [scaleX, scaleY] = [area.width / width, area.height / height];
  const columns = Int32Array.from(
    { length: width },
    (_, x) => (area.x + Math.floor((x + 0.5) * scaleX)) * 4,
  );
  for (let y = 0; y < height; y++) {
    const row = (area.y + Math.floor((y + 0.5) * scaleY)) * stride * 4;
    const out = y * width;
    // Green counts twice: close enough to real luminance, and cheap.
    if (steps) {
      for (let x = 0; x < width; x++) {
        const i = row + columns[x];
        data[out + x] =
          steps[source[i]] + 2 * steps[source[i + 1]] + steps[source[i + 2]];
      }
    } else {
      for (let x = 0; x < width; x++) {
        const i = row + columns[x];
        data[out + x] =
          (source[i] + 2 * source[i + 1] + source[i + 2]) * BYTE_STEP;
      }
    }
  }
  return { width, height, data };
};

/** Mean brightness of 2 x 2 pixels each. */
const averagePixels = (
  source: Uint8ClampedArray | Uint16Array,
  steps: Uint16Array | undefined,
  stride: number,
  { area, width, height }: LumaRequest,
): Luma => {
  const data = new Uint16Array(width * height);
  const below = stride * 4;
  for (let y = 0; y < height; y++) {
    let i = ((area.y + 2 * y) * stride + area.x) * 4;
    let j = i + below;
    const end = (y + 1) * width;
    if (steps) {
      for (let o = y * width; o < end; o++, i += 8, j += 8) {
        data[o] =
          (steps[source[i]] +
            steps[source[i + 2]] +
            steps[source[i + 4]] +
            steps[source[i + 6]] +
            steps[source[j]] +
            steps[source[j + 2]] +
            steps[source[j + 4]] +
            steps[source[j + 6]] +
            2 *
              (steps[source[i + 1]] +
                steps[source[i + 5]] +
                steps[source[j + 1]] +
                steps[source[j + 5]])) >>
          2;
      }
    } else {
      for (let o = y * width; o < end; o++, i += 8, j += 8) {
        data[o] =
          (source[i] +
            source[i + 2] +
            source[i + 4] +
            source[i + 6] +
            source[j] +
            source[j + 2] +
            source[j + 4] +
            source[j + 6] +
            2 *
              (source[i + 1] + source[i + 5] + source[j + 1] + source[j + 5])) *
          (BYTE_STEP / 4);
      }
    }
  }
  return { width, height, data };
};

/** Makes a reader. It throws where a browser has no 2D canvas. */
export const createLumaReader = (): LumaReader => {
  let canvas: OffscreenCanvas | undefined;
  return (frame, request) => {
    const { content } = frame;
    if (content.type === 'pixels') {
      const { pixels } = content;
      const steps = pixels.format === 'rgba8' ? undefined : getHalfFloatSteps();
      const convert =
        request.sampling === 'average' ? averagePixels : pickPixels;
      return convert(pixels.data, steps, pixels.width, request);
    }
    const { area, width, height, sampling } = request;
    canvas ??= new OffscreenCanvas(width, height);
    // Setting a size clears the canvas, so do it only for a new one.
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext('2d', {
      alpha: false,
      willReadFrequently: true,
    });
    if (!context) {
      throw new DOMException('no 2D canvas', 'NotSupportedError');
    }
    context.imageSmoothingEnabled = sampling === 'average';
    context.imageSmoothingQuality = 'low';
    drawFrame(
      context,
      { content, width: frame.width, height: frame.height },
      sampling === 'average'
        ? { x: area.x, y: area.y, width: width * 2, height: height * 2 }
        : area,
      { width, height },
    );
    const { data } = context.getImageData(0, 0, width, height);
    return pickPixels(data, undefined, width, {
      area: { x: 0, y: 0, width, height },
      width,
      height,
      sampling: 'nearest',
    });
  };
};

/**
 * Reads single pixels from the brightness that a camera delivered, for parts
 * inside of what was copied. It is on the same scale as a picture on a canvas:
 * (red + 2 green + blue) / 4 differs from the camera's brightness by a quarter
 * of the blue difference, which is next to nothing on paper.
 */
export const readFromPlanes = ({
  area: copied,
  data: source,
  y: { offset, stride, step },
  isFullRange,
}: CameraPlanes): LumaReader => {
  const steps = Uint16Array.from({ length: 256 }, (_, value) =>
    Math.round(
      LUMA_WHITE *
        Math.min(
          Math.max(isFullRange ? value / 255 : (value - 16) / 219, 0),
          1,
        ),
    ),
  );
  return (_, { area, width, height }) => {
    const data = new Uint16Array(width * height);
    const columns = Int32Array.from(
      { length: width },
      (_, x) =>
        Math.min(
          area.x - copied.x + Math.floor(((x + 0.5) * area.width) / width),
          copied.width - 1,
        ) * step,
    );
    for (let y = 0; y < height; y++) {
      const row = Math.min(
        area.y - copied.y + Math.floor(((y + 0.5) * area.height) / height),
        copied.height - 1,
      );
      const start = offset + row * stride;
      for (let x = 0; x < width; x++) {
        data[y * width + x] = steps[source[start + columns[x]]];
      }
    }
    return { width, height, data };
  };
};
