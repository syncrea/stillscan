import type { Frame } from '@stillscan/core';
import type { Graphics, GpuTexture } from '@stillscan/graphics';

interface Leftover {
  /** The pixels that were read from the texture. They tell whose picture it is. */
  readonly pixels: ArrayBufferView;
  readonly texture: GpuTexture;
}

/** One per GPU context at most, so what is never picked up costs one picture until the next. */
const leftovers = new WeakMap<Graphics, Leftover>();

const pixelsOf = ({ content }: Frame): ArrayBufferView | undefined =>
  content.type === 'pixels' ? content.pixels.data : undefined;

/**
 * Leaves the texture that a frame was read from on the GPU. The next stage
 * gets the very same picture and need not send 50 MB back, which took 0.1 s on
 * the first phone. Takes the texture over.
 */
export const leaveTexture = (
  graphics: Graphics,
  frame: Frame,
  texture: GpuTexture,
): void => {
  const before = leftovers.get(graphics);
  if (before) {
    graphics.free(before.texture);
  }
  const pixels = pixelsOf(frame);
  if (pixels) {
    leftovers.set(graphics, { pixels, texture });
  } else {
    leftovers.delete(graphics);
    graphics.free(texture);
  }
};

/** The texture of a frame, if it was the last one left. It belongs to the caller from now on. */
export const pickUpTexture = (
  graphics: Graphics,
  frame: Frame,
): GpuTexture | undefined => {
  const leftover = leftovers.get(graphics);
  if (!leftover || leftover.pixels !== pixelsOf(frame)) {
    return undefined;
  }
  leftovers.delete(graphics);
  return leftover.texture;
};
