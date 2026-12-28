import { frameArea, type CameraPlanes, type Frame } from '@stillscan/core';
import { LUMA_WHITE, type Luma } from './luma';

/** Pictures that are kept. A twentieth of a frame's memory each, so all of them take less than one frame. */
const MAX_KEPT = 8;

/** A byte of brightness in the steps of a `Luma`. */
const BYTE_STEP = LUMA_WHITE / 255;

/**
 * Brightness at half the size, made while a camera frame's planes are in
 * memory. The align stage needs exactly that, and would have to draw the whole
 * picture on a canvas and fetch it back.
 */
export interface HalfPictures {
  /** Keeps the part of a frame that the planes show. */
  readonly keep: (frame: Frame, planes: CameraPlanes) => void;
  /** The half-size picture of a part that was cut out of a frame, if it was kept. */
  readonly find: (part: Frame) => Luma | undefined;
  readonly clear: () => void;
}

interface Kept {
  readonly timestamp: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

const halvePlane = ({
  width: fullWidth,
  height: fullHeight,
  data: source,
  y: { offset, stride, step },
}: CameraPlanes): Pick<Kept, 'width' | 'height' | 'data'> => {
  const [width, height] = [fullWidth >> 1, fullHeight >> 1];
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    let i = offset + 2 * y * stride;
    const end = (y + 1) * width;
    for (let o = y * width; o < end; o++, i += 2 * step) {
      data[o] =
        (source[i] +
          source[i + step] +
          source[i + stride] +
          source[i + stride + step] +
          2) >>
        2;
    }
  }
  return { width, height, data };
};

export const createHalfPictures = (): HalfPictures => {
  let kept: readonly Kept[] = [];
  return {
    keep: (frame, planes) => {
      const { x, y } = frameArea(frame);
      kept = [
        ...kept.slice(1 - MAX_KEPT),
        {
          timestamp: frame.timestamp,
          x: x + planes.area.x,
          y: y + planes.area.y,
          ...halvePlane(planes),
        },
      ];
    },
    find: (part) => {
      const area = frameArea(part);
      const found = kept.find(
        ({ timestamp, x, y, width, height }) =>
          timestamp === part.timestamp &&
          x === area.x &&
          y === area.y &&
          width === part.width >> 1 &&
          height === part.height >> 1,
      );
      if (!found) {
        return undefined;
      }
      const { width, height, data: bytes } = found;
      // Black may be 16 and white 235: for finding places again only
      // differences count. A loop, because `from` with a function is 30 times slower.
      const data = new Uint16Array(bytes.length);
      for (let i = 0; i < bytes.length; i++) {
        data[i] = bytes[i] * BYTE_STEP;
      }
      return { width, height, data };
    },
    clear: () => {
      kept = [];
    },
  };
};
