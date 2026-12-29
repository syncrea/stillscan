import {
  distance,
  quadToPoints,
  type Detection,
  type Quad,
  type Size,
} from '@stillscan/core';
import {
  cornersAt,
  GLIDE_TIME,
  trackCorners,
  type CornerTrack,
} from '@stillscan/detection';
import type { PageOutline } from '@stillscan/session';

/** Movements below this share of the long side cannot be seen, so nobody is told. */
const VISIBLE = 0.0005;

/** Milliseconds after which the outline has arrived where the last detection put it. */
const ARRIVAL = 400;

/** Milliseconds a slow phone may take for 63 % of the way, and its share of the time between two looks. */
const LONGEST_GLIDE = 200;
const GLIDE_SHARE = 1 / 3;

export interface OutlineOptions {
  /** Called at most once per picture on screen, and only while the outline moves. */
  readonly onChange: (outline: PageOutline | undefined) => void;
  /** Whether looks are so far apart that the outline would jump from one to the next. */
  readonly isSlow: () => boolean;
}

/** Turns a few detections a second into an outline that glides. */
export interface Outline {
  readonly update: (detection: Detection, pictureSize: Size) => void;
  /** Removes the outline. */
  readonly clear: () => void;
}

export const createOutline = ({
  onChange,
  isSlow,
}: OutlineOptions): Outline => {
  let track: CornerTrack | undefined;
  let size: Size | undefined;
  let shown: Quad | undefined;
  let request: number | undefined;

  const show = (quad: Quad | undefined): void => {
    if (!quad || !size) {
      if (shown) {
        shown = undefined;
        onChange(undefined);
      }
      return;
    }
    const before = shown && quadToPoints(shown);
    const limit = VISIBLE * Math.max(size.width, size.height);
    if (
      !before ||
      quadToPoints(quad).some((p, i) => distance(p, before[i]) > limit)
    ) {
      shown = quad;
      onChange({ quad, pictureSize: size });
    }
  };

  const draw = (): void => {
    request = undefined;
    const now = performance.now();
    show(track && cornersAt(track, now));
    const arrival = (ARRIVAL * (track?.glideTime ?? GLIDE_TIME)) / GLIDE_TIME;
    if (track && now - track.updatedAt < arrival) {
      request = requestAnimationFrame(draw);
    }
  };

  const clear = (): void => {
    track = undefined;
    size = undefined;
    if (request !== undefined) {
      cancelAnimationFrame(request);
      request = undefined;
    }
    show(undefined);
  };

  return {
    update: (detection, pictureSize) => {
      if (
        size?.width !== pictureSize.width ||
        size.height !== pictureSize.height
      ) {
        // The phone was turned: the old corners mean nothing in the new picture.
        clear();
        size = pictureSize;
      }
      const now = performance.now();
      const glideTime =
        track && isSlow()
          ? Math.min(
              Math.max((now - track.updatedAt) * GLIDE_SHARE, GLIDE_TIME),
              LONGEST_GLIDE,
            )
          : GLIDE_TIME;
      track = trackCorners(track, detection, now, glideTime);
      if (!track) {
        show(undefined);
      } else {
        request ??= requestAnimationFrame(draw);
      }
    },
    clear,
  };
};
