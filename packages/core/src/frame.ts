import type { Point, Rect, Size } from './geometry';

/**
 * Pixels in memory: RGBA, row by row from the top, no padding. `rgba8` holds
 * bytes; `rgba16f` holds half floats where 1.0 is white, for results that are
 * finer than a byte, such as a stack.
 */
export type PixelImage =
  | (Size & {
      readonly format: 'rgba8';
      readonly data: Uint8ClampedArray<ArrayBuffer>;
    })
  | (Size & {
      readonly format: 'rgba16f';
      readonly data: Uint16Array<ArrayBuffer>;
    });

/**
 * Degrees that a picture has to be turned clockwise until it is upright. A page
 * that somebody rotates has a `PageRotation` instead.
 */
export type QuarterTurn = 90 | 180 | 270;

/** What a frame can be made of. All three are sRGB-encoded and opaque. */
export type FrameContent =
  /** A picture of the camera. There are only a few at a time, so close it soon. */
  | {
      readonly type: 'video-frame';
      readonly videoFrame: VideoFrame;
      /**
       * Set when the browser hands out the sensor's picture as it lies, as
       * Safari does on iPhones. The frame's size and everything that refers to
       * its pixels are upright, only what is drawn or copied from `videoFrame`
       * still has to be turned: use `drawFrame`, `copyToBitmap` or a
       * `PlaneReader`. Frames that reach an app's own stage never have it.
       */
      readonly turn?: QuarterTurn;
    }
  /** A decoded picture, for example of a file. */
  | { readonly type: 'bitmap'; readonly bitmap: ImageBitmap }
  /** Plain pixels that code can read and write. */
  | { readonly type: 'pixels'; readonly pixels: PixelImage };

/** Where a cropped frame sits in the full picture. */
export interface FrameOrigin {
  /** Top-left corner of the crop in the full picture. */
  readonly offset: Point;
  /** Size of the full picture. */
  readonly fullSize: Size;
}

/**
 * One picture and the memory it holds.
 *
 * **One owner.** Whoever receives a frame closes it. A function that only
 * borrows a frame says so and must not close or keep it. Coordinates that
 * refer to a frame are in that frame's own pixels.
 */
export interface Frame extends Size {
  /** Throws after `close()`: using a closed frame is a programming mistake. */
  readonly content: FrameContent;
  /** Capture time in milliseconds. Only differences between frames matter. */
  readonly timestamp: number;
  /** Set when the frame is a crop. */
  readonly origin?: FrameOrigin;
  /** Whether the memory was released or handed on. */
  readonly isClosed: boolean;
  /** Releases the memory. Calling it again does nothing. */
  close(): void;
}

/** What can be said about a frame besides its content. */
export interface FrameOptions {
  /**
   * Capture time in milliseconds.
   * @defaultValue `0`
   */
  readonly timestamp?: number;
  /** Where the frame sits in the full picture, when it is a crop. */
  readonly origin?: FrameOrigin;
}

/** A frame as plain data, for `postMessage`. */
export interface FrameMessage {
  readonly content: FrameContent;
  readonly timestamp: number;
  readonly origin?: FrameOrigin;
}

/** Marks frames across copies of this module, because the worker and the page each bundle one. */
const FRAME_MARK = Symbol.for('stillscan.frame');
const RELEASE = Symbol.for('stillscan.frame.release');

interface OwnedFrame extends Frame {
  readonly [FRAME_MARK]: true;
  /** Gives the content away without closing it. */
  [RELEASE](): FrameContent;
}

const contentSize = (content: FrameContent): Size => {
  switch (content.type) {
    case 'video-frame': {
      const { displayWidth, displayHeight } = content.videoFrame;
      return content.turn === 90 || content.turn === 270
        ? { width: displayHeight, height: displayWidth }
        : { width: displayWidth, height: displayHeight };
    }
    case 'bitmap':
      return { width: content.bitmap.width, height: content.bitmap.height };
    case 'pixels':
      return { width: content.pixels.width, height: content.pixels.height };
  }
};

const closeContent = (content: FrameContent): void => {
  if (content.type === 'video-frame') {
    content.videoFrame.close();
  } else if (content.type === 'bitmap') {
    content.bitmap.close();
  }
};

/** Makes a frame that owns the given content. Always use this; hand-made objects cannot travel to the worker. */
export const createFrame = (
  content: FrameContent,
  { timestamp = 0, origin }: FrameOptions = {},
): Frame => {
  let current: FrameContent | undefined = content;
  const { width, height } = contentSize(content);
  const open = (): FrameContent => {
    if (!current) {
      throw new Error('stillscan: this frame is closed or was given away');
    }
    return current;
  };
  const frame: OwnedFrame = {
    [FRAME_MARK]: true,
    [RELEASE]: () => {
      const released = open();
      current = undefined;
      return released;
    },
    width,
    height,
    timestamp,
    ...(origin && { origin }),
    get content() {
      return open();
    },
    get isClosed() {
      return current === undefined;
    },
    close: () => {
      if (current) {
        closeContent(current);
        current = undefined;
      }
    },
  };
  return frame;
};

export const isFrame = (value: unknown): value is Frame =>
  typeof value === 'object' && value !== null && FRAME_MARK in value;

/** Takes the content out of a frame. The frame counts as closed afterwards; the caller owns the message. */
export const detachFrame = (frame: Frame): FrameMessage => ({
  content: (frame as OwnedFrame)[RELEASE](),
  timestamp: frame.timestamp,
  ...(frame.origin && { origin: frame.origin }),
});

/** Turns a received message back into a frame, which the caller owns. */
export const attachFrame = ({ content, ...options }: FrameMessage): Frame =>
  createFrame(content, options);

/** Takes a borrowed frame over: the original counts as closed, the returned one is the caller's. */
export const moveFrame = (frame: Frame): Frame =>
  attachFrame(detachFrame(frame));

/** What has to be on the transfer list so that a message moves instead of being copied. */
export const frameTransferables = ({
  content,
}: FrameMessage): Transferable[] => {
  switch (content.type) {
    case 'video-frame':
      return [content.videoFrame];
    case 'bitmap':
      return [content.bitmap];
    case 'pixels':
      return [content.pixels.data.buffer];
  }
};

/**
 * Memory a frame holds, in bytes. Bitmaps and video frames do not reveal
 * theirs, so they count as four bytes per pixel, the upper bound in practice.
 */
export const frameByteSize = (frame: Frame): number => {
  const { content } = frame;
  return content.type === 'pixels'
    ? content.pixels.data.byteLength
    : frame.width * frame.height * 4;
};

/** The part of the full picture a frame covers. */
export const frameArea = ({ width, height, origin }: Frame): Rect => ({
  x: origin?.offset.x ?? 0,
  y: origin?.offset.y ?? 0,
  width,
  height,
});

/** Size of the full picture, before any crop. */
export const fullFrameSize = ({ width, height, origin }: Frame): Size =>
  origin?.fullSize ?? { width, height };
