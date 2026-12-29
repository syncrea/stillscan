import {
  distance,
  quadToPoints,
  quadFromPoints,
  type Detection,
  type Point,
  type Quad,
  type QuadPoints,
} from '@stillscan/core';

/** Changes of a corner below this share of the page's size are mostly jitter of the model. */
const JITTER = 0.006;
/** From this share on a change is real movement and is followed completely. */
const MOVEMENT = 0.03;
/** How much of a change is taken over at rest. The rest averages out over a few detections. */
const REST_GAIN = 0.2;
/** Milliseconds after which the drawn outline has done 63 % of its way to a new position. */
export const GLIDE_TIME = 60;
/** Detections in a row without a page that the outline survives, if they come fast enough. */
const MAX_MISSES = 2;
/** Milliseconds without a page after which the next miss ends the outline, for slow devices. */
const MAX_GAP = 600;

/**
 * The outline of a page as it is followed over time. Plain data: every
 * function here returns a new one. Times are in milliseconds on one clock,
 * for example `performance.now()`.
 */
export interface CornerTrack {
  /** Where the outline was at `updatedAt`. */
  readonly from: Quad;
  /** Where it is going: the detections without their jitter. */
  readonly target: Quad;
  readonly updatedAt: number;
  /** How long it takes for 63 % of the way, in milliseconds. */
  readonly glideTime: number;
  /** When a detection last found the page. */
  readonly seenAt: number;
  /** Detections without a page since then. */
  readonly misses: number;
}

const between = (a: Point, b: Point, share: number): Point => ({
  x: a.x + (b.x - a.x) * share,
  y: a.y + (b.y - a.y) * share,
});

const combine = (
  a: Quad,
  b: Quad,
  merge: (a: Point, b: Point) => Point,
): Quad => {
  const others = quadToPoints(b);
  return quadFromPoints(
    quadToPoints(a).map((p, i) => merge(p, others[i])) as unknown as QuadPoints,
  );
};

/** Little of a small change, all of a large one, and no jump in between. */
const gainFor = (change: number): number => {
  const t = Math.min(1, Math.max(0, (change - JITTER) / (MOVEMENT - JITTER)));
  return REST_GAIN + (1 - REST_GAIN) * t * t * (3 - 2 * t);
};

/** Where to draw the outline at a moment. Call it for every picture on screen. */
export const cornersAt = (
  { from, target, updatedAt, glideTime }: CornerTrack,
  time: number,
): Quad => {
  const share = 1 - Math.exp(-Math.max(0, time - updatedAt) / glideTime);
  return combine(from, target, (a, b) => between(a, b, share));
};

/**
 * Takes in a detection. The outline stays calm while the page is still,
 * follows it when it moves, survives one or two missed detections, and ends
 * (`undefined`) when the page is gone.
 *
 * All detections of a track have to be from frames of the same size. Start
 * again with `undefined` when the camera or its orientation changes.
 *
 * @param time - When the result arrived, on the clock used for drawing.
 * @param glideTime - Longer where detections are far apart, so that the outline does not go and stop.
 */
export const trackCorners = (
  track: CornerTrack | undefined,
  detection: Detection,
  time: number,
  glideTime = GLIDE_TIME,
): CornerTrack | undefined => {
  if (!detection.found) {
    const misses = (track?.misses ?? 0) + 1;
    return track && misses <= MAX_MISSES && time - track.seenAt < MAX_GAP
      ? { ...track, misses }
      : undefined;
  }
  const { quad } = detection;
  if (!track) {
    return {
      from: quad,
      target: quad,
      updatedAt: time,
      glideTime,
      seenAt: time,
      misses: 0,
    };
  }
  const { topLeft, topRight, bottomRight, bottomLeft } = quad;
  const size = Math.max(
    distance(topLeft, bottomRight),
    distance(topRight, bottomLeft),
  );
  return {
    from: cornersAt(track, time),
    target: combine(track.target, quad, (from, to) =>
      between(from, to, gainFor(distance(from, to) / size)),
    ),
    updatedAt: time,
    glideTime,
    seenAt: time,
    misses: 0,
  };
};
