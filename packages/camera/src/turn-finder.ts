import type { Size } from '@stillscan/core';
import type { CameraEnvironment } from './environment';
import { compareTurns, type FoundTurn, type Turn } from './turn';

/** A turn that was found is checked again after this many milliseconds: not every way to turn a phone is announced. */
const CHECK_AGAIN = 1000;

/** After the screen or the camera changed, every frame is checked for so long. The camera follows a little later. */
const WATCHFUL = 1000;

/**
 * Finds out how the browser's frames lie compared to the video element.
 *
 * Safari on iPhones shows the camera upright, but `new VideoFrame(video)` is
 * the sensor's picture without its rotation, and nothing says so: WebKit has
 * told `VideoFrame.rotation` only since October 2026 (bug 327664,
 * 324125@main), and Safari 27.2 does not have it. Two turns fit any
 * pair of sizes, so the two pictures are compared.
 */
export interface TurnFinder {
  /**
   * How a frame that was just made of the video has to be turned. Nothing as
   * long as it cannot be told, for example on a blank wall. Then the frame
   * must not be used.
   */
  readonly find: (
    video: HTMLVideoElement,
    frame: VideoFrame,
  ) => Turn | undefined;
  /** The camera was started or the screen turned: what was found may be wrong now. */
  readonly doubt: () => void;
  /** What was found last, for a developer's log. */
  readonly latest: () => FoundTurn | undefined;
}

const isSame = (a: Size, b: Size): boolean =>
  a.width === b.width && a.height === b.height;

export const createTurnFinder = (
  { isWebKit, lookAtBoth }: Pick<CameraEnvironment, 'isWebKit' | 'lookAtBoth'>,
  /** Hears about a turn when it was found for the first time or anew after a doubt, and when it changed. */
  onFound?: (found: FoundTurn) => void,
): TurnFinder => {
  let known: (FoundTurn & { readonly sizes: string }) | undefined;
  let checkAt = -Infinity;
  let watchfulUntil = -Infinity;

  return {
    find: (video, frame) => {
      const shown = { width: video.videoWidth, height: video.videoHeight };
      const held = { width: frame.displayWidth, height: frame.displayHeight };
      const isOnItsSide =
        !isSame(shown, held) &&
        isSame(shown, { width: held.height, height: held.width });
      if (!isWebKit && !isOnItsSide) {
        return 0;
      }
      const now = performance.now();
      const sizes = [shown.width, shown.height, held.width, held.height].join();
      if (known && known.sizes !== sizes) {
        known = undefined;
      }
      if (known && now < checkAt) {
        return known.turn;
      }
      const looks = lookAtBoth(video, frame);
      const found =
        looks &&
        compareTurns(
          looks,
          isOnItsSide
            ? [90, 270]
            : isSame(shown, held) && shown.width !== shown.height
              ? [0, 180]
              : [0, 90, 180, 270],
        );
      if (found) {
        const isNews = known?.turn !== found.turn;
        known = { ...found, sizes };
        if (isNews) {
          onFound?.(found);
        }
      }
      checkAt = now < watchfulUntil ? now : now + CHECK_AGAIN;
      return known?.turn;
    },
    doubt: () => {
      known = undefined;
      watchfulUntil = performance.now() + WATCHFUL;
    },
    latest: () => known,
  };
};
