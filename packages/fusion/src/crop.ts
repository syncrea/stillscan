import {
  createFrame,
  frameArea,
  fullFrameSize,
  mapQuad,
  moveFrame,
  type Frame,
  type FrameContent,
  type FrameOrigin,
  type PixelImage,
  type Quad,
  type Rect,
  type Size,
} from '@stillscan/core';
import { boundsInside } from './sharpness';

/** Room around the page for the hand's movement between frames, as a share of the page's longer side. */
const MARGIN = 0.05;

/**
 * The part of a picture that is kept: the page and some room around it. Its
 * corner and its size are even where the picture allows it, because a camera
 * has one colour for 2 x 2 pixels.
 */
export const pageArea = (quad: Quad, size: Size): Rect => {
  const { x, y, width, height } = boundsInside(quad, size);
  const margin = Math.ceil(Math.max(width, height) * MARGIN);
  const left = Math.max(x - margin, 0) & ~1;
  const top = Math.max(y - margin, 0) & ~1;
  const evenUp = (value: number): number => value + (value & 1);
  return {
    x: left,
    y: top,
    width: Math.min(evenUp(x + width + margin), size.width) - left,
    height: Math.min(evenUp(y + height + margin), size.height) - top,
  };
};

/** A quad as seen from a crop. */
export const quadInArea = (quad: Quad, { x, y }: Rect): Quad =>
  mapQuad(quad, (point) => ({ x: point.x - x, y: point.y - y }));

const cropPixels = (
  image: PixelImage,
  { x, y, width, height }: Rect,
): PixelImage => {
  const copyRows = <T extends Uint8ClampedArray | Uint16Array>(
    source: T,
    output: T,
  ): T => {
    for (let row = 0; row < height; row++) {
      const start = ((y + row) * image.width + x) * 4;
      output.set(source.subarray(start, start + width * 4), row * width * 4);
    }
    return output;
  };
  const length = width * height * 4;
  return image.format === 'rgba8'
    ? {
        format: 'rgba8',
        width,
        height,
        data: copyRows(image.data, new Uint8ClampedArray(length)),
      }
    : {
        format: 'rgba16f',
        width,
        height,
        data: copyRows(image.data, new Uint16Array(length)),
      };
};

/**
 * Takes a frame over and gives back only a part of it. The original is closed
 * in every case, also when copying fails. A camera's `VideoFrame` always
 * becomes a bitmap: the camera stops when too many of its frames are held.
 */
export const cropFrame = async (frame: Frame, area: Rect): Promise<Frame> => {
  const isWhole =
    area.x === 0 &&
    area.y === 0 &&
    area.width === frame.width &&
    area.height === frame.height;
  const { content, timestamp } = frame;
  if (isWhole && content.type !== 'video-frame') {
    return moveFrame(frame);
  }
  try {
    const { x, y } = frameArea(frame);
    const origin: FrameOrigin | undefined = isWhole
      ? frame.origin
      : {
          offset: { x: x + area.x, y: y + area.y },
          fullSize: fullFrameSize(frame),
        };
    const part: FrameContent =
      content.type === 'pixels'
        ? { type: 'pixels', pixels: cropPixels(content.pixels, area) }
        : {
            type: 'bitmap',
            bitmap: await createImageBitmap(
              content.type === 'bitmap' ? content.bitmap : content.videoFrame,
              area.x,
              area.y,
              area.width,
              area.height,
            ),
          };
    return createFrame(part, { timestamp, ...(origin && { origin }) });
  } finally {
    frame.close();
  }
};
