import type { Rect } from '@stillscan/core';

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
  /** Wraps the current picture without copying it. */
  readonly createVideoFrame: (video: HTMLVideoElement) => VideoFrame;
  /** Copies the current picture, or a part of it. */
  readonly createBitmap: (
    video: HTMLVideoElement,
    crop?: Rect,
  ) => Promise<ImageBitmap>;
}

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
  createVideoFrame: (video) => new VideoFrame(video),
  createBitmap: (video, crop) =>
    crop
      ? createImageBitmap(video, crop.x, crop.y, crop.width, crop.height)
      : createImageBitmap(video),
});
