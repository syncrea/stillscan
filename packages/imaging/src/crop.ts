import {
  copyToBitmap,
  createFrame,
  type Frame,
  type PixelImage,
  type Rect,
} from '@stillscan/core';

export interface CroppedFrame {
  /** Owned by the caller. Smaller than `area` when it had to be scaled down. */
  readonly frame: Frame;
  /** What the crop shows, in the original frame's pixels. */
  readonly area: Rect;
}

/** Pixels around the page that the resampling may look at. */
const MARGIN = 8;

type HalfFloatImage = Extract<PixelImage, { readonly format: 'rgba16f' }>;

const cropHalfFloats = (
  { data, width: stride }: HalfFloatImage,
  { x, y, width, height }: Rect,
): HalfFloatImage => {
  const cropped = new Uint16Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * stride + x) * 4;
    cropped.set(data.subarray(start, start + width * 4), row * width * 4);
  }
  return { format: 'rgba16f', width, height, data: cropped };
};

/**
 * Copies a part of a borrowed frame, scaled down when it is longer than
 * `maxSide`. Browsers do the scaling, which they only offer for eight bits.
 *
 * @returns `undefined` when the part cannot be made small enough.
 */
export const cropFrame = async (
  frame: Frame,
  around: Rect,
  maxSide: number,
): Promise<CroppedFrame | undefined> => {
  const x = Math.max(0, Math.floor(around.x) - MARGIN);
  const y = Math.max(0, Math.floor(around.y) - MARGIN);
  const area: Rect = {
    x,
    y,
    width:
      Math.min(frame.width, Math.ceil(around.x + around.width) + MARGIN) - x,
    height:
      Math.min(frame.height, Math.ceil(around.y + around.height) + MARGIN) - y,
  };
  if (area.width <= 0 || area.height <= 0) {
    return undefined;
  }
  const scale = Math.min(1, maxSide / Math.max(area.width, area.height));
  const { content } = frame;
  if (content.type === 'pixels' && content.pixels.format === 'rgba16f') {
    return scale === 1
      ? {
          frame: createFrame({
            type: 'pixels',
            pixels: cropHalfFloats(content.pixels, area),
          }),
          area,
        }
      : undefined;
  }
  const size = {
    width: Math.max(1, Math.floor(area.width * scale)),
    height: Math.max(1, Math.floor(area.height * scale)),
  };
  const copy = (): Promise<ImageBitmap> =>
    content.type === 'pixels'
      ? createImageBitmap(
          new ImageData(
            content.pixels.data as Uint8ClampedArray<ArrayBuffer>,
            frame.width,
            frame.height,
          ),
          area.x,
          area.y,
          area.width,
          area.height,
          {
            resizeWidth: size.width,
            resizeHeight: size.height,
            resizeQuality: 'high',
          },
        )
      : copyToBitmap(
          { content, width: frame.width, height: frame.height },
          area,
          size,
        );
  const bitmap = await copy().catch(() => undefined);
  return bitmap && { frame: createFrame({ type: 'bitmap', bitmap }), area };
};
