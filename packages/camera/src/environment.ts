import { releaseCanvas, type Rect } from '@stillscan/core';
import { LOOK_SIZE, type TwoLooks } from './turn';

/** The browser features the camera needs. Tests replace them; apps never have to. */
export interface CameraEnvironment {
  /** Missing on insecure pages and in browsers without camera access. */
  readonly mediaDevices?: Pick<
    MediaDevices,
    'getUserMedia' | 'enumerateDevices'
  >;
  readonly isSecureContext: boolean;
  /** Whether live frames can be read at all: `VideoFrame` and `requestVideoFrameCallback`. */
  readonly canReadFrames: boolean;
  /** Calls back whenever the page becomes visible again, until the signal aborts. */
  readonly onPageVisible: (callback: () => void, signal: AbortSignal) => void;
  /** Calls back whenever the page is hidden or left, until the signal aborts. */
  readonly onPageHidden: (callback: () => void, signal: AbortSignal) => void;
  /** Whether the page and the video on it are in view, so that pictures have to come. */
  readonly isInView: (video: HTMLVideoElement) => boolean;
  /** Wraps the current picture without copying it. Throws when there is none at the moment. */
  readonly createVideoFrame: (video: HTMLVideoElement) => VideoFrame;
  /**
   * Whether this is Apple's engine. Its frames may lie on their side or upside
   * down without a word about it, and are black when it lost their memory.
   */
  readonly isWebKit: boolean;
  /** Draws what the video shows and a frame of it very small. Nothing without a 2D canvas. */
  readonly lookAtBoth: (
    video: HTMLVideoElement,
    frame: VideoFrame,
  ) => TwoLooks | undefined;
  /** Copies what the video shows, which is always upright. At once, unlike `createBitmap`, but slow. */
  readonly drawPicture: (video: HTMLVideoElement) => ImageBitmap | undefined;
  /** Calls back whenever the screen was turned, until the signal aborts. */
  readonly onScreenTurned: (callback: () => void, signal: AbortSignal) => void;
  /** Copies the current picture, or a part of it. */
  readonly createBitmap: (
    video: HTMLVideoElement,
    crop?: Rect,
  ) => Promise<ImageBitmap>;
}

let looks: OffscreenCanvas | undefined;

/** Both pictures side by side on one canvas, so that they are fetched from the GPU in one go. */
const lookAtBoth = (
  video: HTMLVideoElement,
  frame: VideoFrame,
): TwoLooks | undefined => {
  looks ??= new OffscreenCanvas(LOOK_SIZE * 2, LOOK_SIZE);
  // Not `willReadFrequently`: then the large pictures would come to the CPU.
  const context = looks.getContext('2d', { alpha: false });
  if (!context) {
    return undefined;
  }
  context.imageSmoothingQuality = 'medium';
  context.drawImage(video, 0, 0, LOOK_SIZE, LOOK_SIZE);
  context.drawImage(frame, LOOK_SIZE, 0, LOOK_SIZE, LOOK_SIZE);
  const { data } = context.getImageData(0, 0, LOOK_SIZE * 2, LOOK_SIZE);
  const readFrom = (left: number): Float32Array =>
    Float32Array.from({ length: LOOK_SIZE ** 2 }, (_, i) => {
      const at =
        (Math.floor(i / LOOK_SIZE) * LOOK_SIZE * 2 + left + (i % LOOK_SIZE)) *
        4;
      return 0.3 * data[at] + 0.6 * data[at + 1] + 0.1 * data[at + 2];
    });
  return { shown: readFrom(0), held: readFrom(LOOK_SIZE) };
};

const drawPicture = (video: HTMLVideoElement): ImageBitmap | undefined => {
  const { videoWidth: width, videoHeight: height } = video;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { alpha: false });
  context?.drawImage(video, 0, 0, width, height);
  const bitmap = context ? canvas.transferToImageBitmap() : undefined;
  releaseCanvas(canvas);
  return bitmap;
};

/** The real browser. */
export const browserEnvironment = (): CameraEnvironment => ({
  mediaDevices: navigator.mediaDevices as MediaDevices | undefined,
  isSecureContext,
  canReadFrames:
    typeof VideoFrame === 'function' &&
    'requestVideoFrameCallback' in HTMLVideoElement.prototype,
  onPageVisible: (callback, signal) =>
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'visible') {
          callback();
        }
      },
      { signal },
    ),
  onPageHidden: (callback, signal) => {
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') {
          callback();
        }
      },
      { signal },
    );
    window.addEventListener('pagehide', callback, { signal });
  },
  isInView: (video) => {
    const { top, left, bottom, right, width } = video.getBoundingClientRect();
    return (
      document.visibilityState === 'visible' &&
      width > 0 &&
      bottom > 0 &&
      right > 0 &&
      top < innerHeight &&
      left < innerWidth
    );
  },
  createVideoFrame: (video) => new VideoFrame(video),
  // Every browser on an iPhone with Apple's engine says so, whatever its name.
  isWebKit: navigator.vendor.startsWith('Apple'),
  lookAtBoth,
  drawPicture,
  onScreenTurned: (callback, signal) => {
    // Safari had only the second one for a long time.
    window.screen.orientation?.addEventListener('change', callback, {
      signal,
    });
    window.addEventListener('orientationchange', callback, { signal });
  },
  createBitmap: (video, crop) =>
    crop
      ? createImageBitmap(video, crop.x, crop.y, crop.width, crop.height)
      : createImageBitmap(video),
});
