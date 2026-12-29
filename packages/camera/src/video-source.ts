import {
  createFrame,
  fail,
  succeed,
  type Frame,
  type Rect,
  type Result,
  type Size,
} from '@stillscan/core';
import type { CameraEnvironment } from './environment';
import { describeError } from './failures';
import type { TurnFinder } from './turn-finder';
import type {
  BurstFailureCode,
  BurstOptions,
  PictureSource,
  WatchOptions,
} from './picture-source';

/** Longest wait for a picture in a burst. The lab phone needs 30 ms; a hidden page gets none at all. */
const STALL_MS = 3000;

export interface VideoSourceOptions {
  readonly video: HTMLVideoElement;
  readonly environment: CameraEnvironment;
  /**
   * The current run of the camera, or `undefined` when it is not running.
   * When the run ends it is aborted with the code as the reason.
   */
  readonly currentRun: () => AbortSignal | undefined;
  /** Makes frames upright. */
  readonly turns: TurnFinder;
  /** The browser announced a picture and then had none, now for so many milliseconds. */
  readonly onMissing?: (milliseconds: number) => void;
}

/** The size of what a video element shows, or `undefined` before the first picture. */
export const videoSize = ({
  videoWidth,
  videoHeight,
}: HTMLVideoElement): Size | undefined =>
  videoWidth > 0 && videoHeight > 0
    ? { width: videoWidth, height: videoHeight }
    : undefined;

/** Whole pixels that cover the area, inside the picture. `undefined` when nothing is left. */
export const fitCrop = (
  crop: Rect,
  { width, height }: Size,
): Rect | undefined => {
  const x = Math.max(0, Math.floor(crop.x));
  const y = Math.max(0, Math.floor(crop.y));
  const right = Math.min(width, Math.ceil(crop.x + crop.width));
  const bottom = Math.min(height, Math.ceil(crop.y + crop.height));
  return right > x && bottom > y
    ? { x, y, width: right - x, height: bottom - y }
    : undefined;
};

/** Reads pictures from a playing video through `requestVideoFrameCallback`. */
export const createVideoSource = ({
  video,
  environment,
  currentRun,
  turns,
  onMissing,
}: VideoSourceOptions): PictureSource => {
  const currentSize = (): Size | undefined =>
    currentRun() ? videoSize(video) : undefined;
  let isWatched = false;

  let missingSince: number | undefined;
  /** The latest picture: its time as told, as handed out, and when that was. */
  let latest: Readonly<Record<'told' | 'time' | 'at', number>> | undefined;

  /**
   * The time of a picture in milliseconds. It always moves on, because whoever
   * waits for a time to pass would wait for ever. The browser's own time does
   * not: a camera that was opened again counts from 0 once more, and for a live
   * camera a browser may tell 0 for every picture. Then our clock counts.
   */
  const timeOf = (mediaTime: number): number => {
    const told = mediaTime * 1000;
    const at = performance.now();
    const time = !latest
      ? told
      : latest.time +
        (told > latest.told ? told - latest.told : at - latest.at);
    latest = { told, time, at };
    return time;
  };

  /** The current picture, upright. */
  const takeFrame = (timestamp: number): Frame | undefined => {
    let videoFrame: VideoFrame | undefined;
    try {
      videoFrame = environment.createVideoFrame(video);
      const turn = turns.find(video, videoFrame);
      if (turn !== undefined) {
        return createFrame(
          { type: 'video-frame', videoFrame, ...(turn !== 0 && { turn }) },
          { timestamp },
        );
      }
      // Rather slow than lying on its side.
      videoFrame.close();
      const bitmap = environment.drawPicture(video);
      return bitmap && createFrame({ type: 'bitmap', bitmap }, { timestamp });
    } catch {
      // Safari has no picture for a moment, for example when another app took the camera.
      videoFrame?.close();
      return undefined;
    }
  };

  const nextFrame = (mediaTime: number): Frame | undefined => {
    const frame = takeFrame(timeOf(mediaTime));
    if (frame) {
      missingSince = undefined;
    } else {
      missingSince ??= performance.now();
      onMissing?.(performance.now() - missingSince);
    }
    return frame;
  };

  const watch = ({ onFrame, isReady = () => true }: WatchOptions) => {
    if (isWatched) {
      throw new Error('stillscan: the live picture already has a consumer');
    }
    isWatched = true;
    let isActive = true;
    let handle = 0;
    const next = (): void => {
      handle = video.requestVideoFrameCallback((_, { mediaTime }) => {
        // First, so that an exception below cannot end the live picture.
        next();
        if (currentSize() && isReady()) {
          const frame = nextFrame(mediaTime);
          if (frame) {
            onFrame(frame);
          }
        }
      });
    };
    next();
    return () => {
      if (isActive) {
        isActive = false;
        isWatched = false;
        video.cancelVideoFrameCallback(handle);
      }
    };
  };

  const burst = async ({
    count,
    crop,
    signal,
    onFrame,
  }: BurstOptions): Promise<Result<number, BurstFailureCode>> => {
    if (signal?.aborted) {
      return fail('aborted');
    }
    const run = currentRun();
    const fullSize = currentSize();
    if (!run || !fullSize) {
      return fail('not-running');
    }
    const area = crop && fitCrop(crop, fullSize);
    if (crop && !area) {
      return fail('capture-failed', 'the crop lies outside the picture');
    }

    return new Promise((resolve, reject) => {
      const cleanUp = new AbortController();
      let handle = 0;
      let stall: ReturnType<typeof setTimeout> | undefined;
      let delivered = 0;
      let isBusy = false;

      const end = (settle: () => void): void => {
        if (!cleanUp.signal.aborted) {
          cleanUp.abort();
          clearTimeout(stall);
          video.cancelVideoFrameCallback(handle);
          settle();
        }
      };
      const finish = (result: Result<number, BurstFailureCode>): void =>
        end(() => resolve(result));
      const waitForPicture = (): void => {
        stall = setTimeout(
          () => finish(fail('capture-failed', `no picture for ${STALL_MS} ms`)),
          STALL_MS,
        );
      };

      const take = async (timestamp: number): Promise<void> => {
        const size = videoSize(video);
        if (size?.width !== fullSize.width || size.height !== fullSize.height) {
          finish(fail('capture-failed', 'the picture changed its size'));
          return;
        }
        let bitmap: ImageBitmap;
        try {
          bitmap = await environment.createBitmap(video, area);
        } catch (error) {
          finish(fail('capture-failed', describeError(error)));
          return;
        }
        if (cleanUp.signal.aborted) {
          bitmap.close();
          return;
        }
        delivered++;
        await onFrame(
          createFrame(
            { type: 'bitmap', bitmap },
            {
              timestamp,
              ...(area && {
                origin: { offset: { x: area.x, y: area.y }, fullSize },
              }),
            },
          ),
        );
        if (delivered >= count) {
          finish(succeed(delivered));
        }
      };

      const next = (): void => {
        handle = video.requestVideoFrameCallback(async (_, { mediaTime }) => {
          // Before the copy, so that a copy shorter than a frame misses none.
          next();
          if (isBusy) {
            return;
          }
          isBusy = true;
          clearTimeout(stall);
          try {
            await take(timeOf(mediaTime));
          } catch (error) {
            // Only the receiver throws here, which is a bug on its side.
            end(() => reject(error));
          }
          isBusy = false;
          if (!cleanUp.signal.aborted) {
            waitForPicture();
          }
        });
      };

      const options = { signal: cleanUp.signal };
      signal?.addEventListener('abort', () => finish(fail('aborted')), options);
      run.addEventListener(
        'abort',
        () =>
          finish(
            fail(run.reason === 'camera-ended' ? 'camera-ended' : 'aborted'),
          ),
        options,
      );
      waitForPicture();
      next();
    });
  };

  return {
    get size() {
      return currentSize();
    },
    watch,
    burst,
  };
};
