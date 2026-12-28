import { createFrame, type Frame, type PixelImage } from '@stillscan/core';

/** A frame of one colour per pixel, from a function that gives red, green and blue from 0 to 255. */
export const paintFrame = (
  width: number,
  height: number,
  colourAt: (x: number, y: number) => readonly [number, number, number],
  timestamp = 0,
): Frame => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set([...colourAt(x, y), 255], (y * width + x) * 4);
    }
  }
  return createFrame(
    { type: 'pixels', pixels: { format: 'rgba8', width, height, data } },
    { timestamp },
  );
};

/** The pixels of a frame that is in memory. */
export const pixelsOf = (frame: Frame): PixelImage => {
  if (frame.content.type !== 'pixels') {
    throw new Error('expected pixels');
  }
  return frame.content.pixels;
};

export const notAborted = (): { readonly signal: AbortSignal } => ({
  signal: new AbortController().signal,
});
