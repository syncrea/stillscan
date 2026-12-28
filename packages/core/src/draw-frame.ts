import { createFrame, type Frame, type FrameContent } from './frame';
import type { Rect, Size } from './geometry';

/** What a canvas can draw: everything but plain pixels. */
export type DrawableContent = Exclude<
  FrameContent,
  { readonly type: 'pixels' }
>;

type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Draws a part of a borrowed picture, upright, so that it fills
 * `size` from the canvas' corner on. The picture is always drawn as a whole
 * and the canvas cuts it: Safari ignores the part that is asked for when it
 * draws a `VideoFrame`, and squeezes the whole picture into the place instead.
 */
export const drawFrame = (
  context: Context2D,
  frame: Size & { readonly content: DrawableContent },
  area: Rect,
  size: Size,
): void => {
  const { content, width, height } = frame;
  if (content.type === 'bitmap') {
    context.drawImage(
      content.bitmap,
      area.x,
      area.y,
      area.width,
      area.height,
      0,
      0,
      size.width,
      size.height,
    );
    return;
  }
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.scale(size.width / area.width, size.height / area.height);
  context.translate(-area.x, -area.y);
  switch (content.turn) {
    case 90:
      context.transform(0, 1, -1, 0, width, 0);
      break;
    case 180:
      context.transform(-1, 0, 0, -1, width, height);
      break;
    case 270:
      context.transform(0, -1, 1, 0, 0, height);
      break;
  }
  const isOnItsSide = content.turn === 90 || content.turn === 270;
  context.drawImage(
    content.videoFrame,
    0,
    0,
    isOnItsSide ? height : width,
    isOnItsSide ? width : height,
  );
  context.restore();
};

/**
 * Lets go of a canvas' memory at once. A large one takes 50 MB of the GPU's
 * memory, and the garbage collector sees only the small object in front of it.
 */
export const releaseCanvas = (canvas: OffscreenCanvas): void => {
  canvas.width = 1;
  canvas.height = 1;
};

/** A canvas with a part of a borrowed picture, upright. Throws where a browser has no 2D canvas. */
export const drawToCanvas = (
  frame: Size & { readonly content: DrawableContent },
  area: Rect,
  size: Size = area,
): OffscreenCanvas => {
  const canvas = new OffscreenCanvas(size.width, size.height);
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) {
    throw new DOMException('no 2D canvas', 'NotSupportedError');
  }
  context.imageSmoothingQuality = 'high';
  drawFrame(context, frame, area, size);
  return canvas;
};

let canCropFrames: Promise<boolean> | undefined;

/** Tries out whether this browser cuts the right part out of a `VideoFrame`. Safari 27 does not. */
const cropsVideoFrames = (): Promise<boolean> => {
  const tryIt = async (): Promise<boolean> => {
    // The left half is black, the right one white.
    const canvas = new OffscreenCanvas(32, 16);
    const context = canvas.getContext('2d');
    if (!context) {
      return false;
    }
    context.fillStyle = '#000';
    context.fillRect(0, 0, 32, 16);
    context.fillStyle = '#fff';
    context.fillRect(16, 0, 16, 16);
    const videoFrame = new VideoFrame(canvas, { timestamp: 0 });
    try {
      const bitmap = await createImageBitmap(videoFrame, 16, 0, 16, 16);
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return context.getImageData(3, 8, 1, 1).data[0] > 200;
    } finally {
      videoFrame.close();
    }
  };
  canCropFrames ??= tryIt().catch(() => false);
  return canCropFrames;
};

/**
 * Copies a part of a borrowed picture into a bitmap of its own, upright.
 *
 * @param size - Scales the part to this size.
 */
export const copyToBitmap = async (
  frame: Size & { readonly content: DrawableContent },
  area: Rect,
  size: Size = area,
): Promise<ImageBitmap> => {
  const { content } = frame;
  if (
    content.type === 'video-frame' &&
    // Chromium cuts out the wrong part of frames that it turns itself.
    (content.turn ||
      (content.videoFrame as { readonly rotation?: number }).rotation ||
      !(await cropsVideoFrames()))
  ) {
    const canvas = drawToCanvas(frame, area, size);
    const bitmap = canvas.transferToImageBitmap();
    releaseCanvas(canvas);
    return bitmap;
  }
  return createImageBitmap(
    content.type === 'bitmap' ? content.bitmap : content.videoFrame,
    area.x,
    area.y,
    area.width,
    area.height,
    ...(size.width === area.width && size.height === area.height
      ? []
      : [
          {
            resizeWidth: size.width,
            resizeHeight: size.height,
            resizeQuality: 'high' as const,
          },
        ]),
  );
};

/** Whether the browser's picture inside a frame still has to be turned. */
export const isTurned = ({ content }: Frame): boolean =>
  content.type === 'video-frame' && content.turn !== undefined;

/** An upright copy of a borrowed frame, for code that knows nothing of turns. It belongs to the caller. */
export const copyUpright = async (frame: Frame): Promise<Frame> => {
  const { content, width, height, timestamp, origin } = frame;
  if (content.type === 'pixels') {
    throw new Error('stillscan: pixels are always upright');
  }
  const bitmap = await copyToBitmap(
    { content, width, height },
    { x: 0, y: 0, width, height },
  );
  return createFrame(
    { type: 'bitmap', bitmap },
    { timestamp, ...(origin && { origin }) },
  );
};
