import {
  distance,
  quadToPoints,
  type Detection,
  type Quad,
  type Size,
} from '@stillscan/core';
import {
  cornersAt,
  trackCorners,
  type CornerTrack,
} from '@stillscan/detection';
import type { PageOutline } from '@stillscan/session';

/** Movements below this share of the long side cannot be seen, so nobody is told. */
const VISIBLE = 0.0005;

/** Milliseconds after which the outline has arrived where the last detection put it. */
const ARRIVAL = 400;

export interface OutlineOptions {
  /** Called at most once per picture on screen, and only while the outline moves. */
  readonly onChange: (outline: PageOutline | undefined) => void;
}

/** Turns a few detections a second into an outline that glides. */
export interface Outline {
  readonly update: (detection: Detection, pictureSize: Size) => void;
  /** Removes the outline. */
  readonly clear: () => void;
}

export const createOutline = ({ onChange }: OutlineOptions): Outline => {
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
    if (track && now - track.updatedAt < ARRIVAL) {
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
      track = trackCorners(track, detection, performance.now());
      if (!track) {
        show(undefined);
      } else {
        request ??= requestAnimationFrame(draw);
      }
    },
    clear,
  };
};
