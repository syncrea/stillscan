import type { Frame, PixelImage } from './frame';
import type { Rect, Size } from './geometry';

/**
 * A part of a camera frame as the camera delivered it: brightness (Y) at full
 * resolution, the two colour differences (U, V) at half of it.
 */
export interface CameraPlanes extends Size {
  /** Which part of the frame this is, in the frame's pixels. The corner is even. */
  readonly area: Rect;
  /** Belongs to the `PlaneReader` and is overwritten by its next call. */
  readonly data: Uint8Array;
  readonly y: PlaneLayout;
  readonly u: PlaneLayout;
  readonly v: PlaneLayout;
  /** Brightness runs from 0 to 255 instead of 16 to 235. */
  readonly isFullRange: boolean;
  readonly matrix: 'bt601' | 'bt709' | 'bt2020';
}

/** Where a plane lies in the data. */
export interface PlaneLayout {
  readonly offset: number;
  /** Bytes from one row to the next. */
  readonly stride: number;
  /** Bytes from one value to the next: 2 where U and V alternate. */
  readonly step: number;
}

/**
 * Copies a part of a borrowed camera frame into memory, or answers nothing
 * when the frame does not have such planes or the browser does not hand them
 * out. Then a canvas has to do.
 */
export type PlaneReader = (
  frame: Frame,
  area: Rect,
) => Promise<CameraPlanes | undefined>;

/** Not in every browser and not in every version of the types. */
type TurnedFrame = VideoFrame & {
  readonly rotation?: number;
  readonly flip?: boolean;
};

/** What is displayed has to be what is stored, or the area would lie elsewhere. */
const isStraight = (frame: TurnedFrame): boolean =>
  !frame.rotation &&
  !frame.flip &&
  frame.visibleRect?.width === frame.displayWidth &&
  frame.visibleRect.height === frame.displayHeight;

const matrixOf = ({ matrix }: VideoColorSpace): CameraPlanes['matrix'] => {
  switch (String(matrix)) {
    case 'bt709':
      return 'bt709';
    case 'bt2020-ncl':
      return 'bt2020';
    default:
      return 'bt601';
  }
};

/**
 * Makes a reader. It keeps its memory between frames, because a full one takes
 * 19 MB, so only one call may run at a time and its result has to be used up
 * before the next.
 *
 * This is by far the fastest way to look at a camera frame. A canvas makes the
 * browser convert the whole picture on the GPU and fetch it back: 250 ms
 * instead of 37 on the first measured phone.
 */
export const createPlaneReader = (): PlaneReader => {
  let memory = new Uint8Array(0);
  return async ({ content }, area) => {
    if (content.type !== 'video-frame') {
      return undefined;
    }
    const { videoFrame } = content;
    const { format, visibleRect, colorSpace } = videoFrame;
    if (
      (format !== 'I420' && format !== 'NV12') ||
      !visibleRect ||
      !isStraight(videoFrame)
    ) {
      return undefined;
    }
    // One pair of colours covers 2 x 2 pixels, so the part has to be even.
    const [x, y] = [area.x & ~1, area.y & ~1];
    const width = Math.min(area.x + area.width - x, visibleRect.width - x) & ~1;
    const height =
      Math.min(area.y + area.height - y, visibleRect.height - y) & ~1;
    if (width < 2 || height < 2) {
      return undefined;
    }
    const rect = {
      x: visibleRect.x + x,
      y: visibleRect.y + y,
      width,
      height,
    };
    try {
      const size = videoFrame.allocationSize({ rect });
      if (memory.length < size) {
        memory = new Uint8Array(size);
      }
      const [first, second, third] = await videoFrame.copyTo(memory, { rect });
      const [u, v] =
        format === 'NV12'
          ? [
              { ...second, step: 2 },
              { ...second, offset: second.offset + 1, step: 2 },
            ]
          : [
              { ...second, step: 1 },
              { ...third, step: 1 },
            ];
      return {
        area: { x, y, width, height },
        width,
        height,
        data: memory,
        y: { ...first, step: 1 },
        u,
        v,
        isFullRange: colorSpace.fullRange === true,
        matrix: matrixOf(colorSpace),
      };
    } catch {
      // Protected or odd frames. Nothing is lost but time.
      return undefined;
    }
  };
};

/** Weights of red and blue in the brightness. */
const LUMA_WEIGHTS = {
  bt601: [0.299, 0.114],
  bt709: [0.2126, 0.0722],
  bt2020: [0.2627, 0.0593],
} as const;

/** Samples per direction that are averaged for a pixel of a small picture. */
const SAMPLES = 3;

/**
 * A small copy in RGB, worked out on the CPU. Each pixel is the mean of 3 x 3
 * samples of the brightness and one of the colour, which has less detail and
 * less weight.
 */
export const shrinkPlanes = (
  { data, y, u, v, isFullRange, matrix, ...from }: CameraPlanes,
  { width, height }: Size,
): Extract<PixelImage, { readonly format: 'rgba8' }> => {
  const result = new Uint8ClampedArray(width * height * 4);
  const at = (i: number, count: number, size: number): number =>
    Math.min(size - 1, Math.floor(((i + 0.5) * size) / count));
  const columns = Int32Array.from({ length: width * SAMPLES }, (_, i) =>
    at(i, width * SAMPLES, from.width),
  );
  const colourColumns = Int32Array.from({ length: width }, (_, i) =>
    at(i, width, from.width >> 1),
  );
  const [red, blue] = LUMA_WEIGHTS[matrix];
  const green = 1 - red - blue;
  const [black, lumaScale, colourScale] = isFullRange
    ? [0, 1, 1]
    : [16, 255 / 219, 255 / 224];
  const light = lumaScale / SAMPLES ** 2;
  const fromV = 2 * (1 - red) * colourScale;
  const fromU = 2 * (1 - blue) * colourScale;
  const sums = new Uint32Array(width);
  for (let row = 0; row < height; row++) {
    sums.fill(0);
    for (let sample = 0; sample < SAMPLES; sample++) {
      const start =
        y.offset +
        at(row * SAMPLES + sample, height * SAMPLES, from.height) * y.stride;
      for (let x = 0, i = 0; x < width; x++, i += SAMPLES) {
        for (let k = 0; k < SAMPLES; k++) {
          sums[x] += data[start + columns[i + k]];
        }
      }
    }
    const colourRow = at(row, height, from.height >> 1);
    const uRow = u.offset + colourRow * u.stride;
    const vRow = v.offset + colourRow * v.stride;
    for (let x = 0, o = row * width * 4; x < width; x++, o += 4) {
      const brightness = sums[x] * light - black * lumaScale;
      const column = colourColumns[x];
      const b = (data[uRow + column * u.step] - 128) * fromU;
      const r = (data[vRow + column * v.step] - 128) * fromV;
      result[o] = brightness + r;
      result[o + 1] = brightness - (red * r + blue * b) / green;
      result[o + 2] = brightness + b;
      result[o + 3] = 255;
    }
  }
  return { format: 'rgba8', width, height, data: result };
};
