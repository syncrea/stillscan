import {
  applyHomography,
  applyHomographyToQuad,
  composeHomographies,
  fail,
  frameArea,
  homographyBetweenQuads,
  IDENTITY_HOMOGRAPHY,
  isValidQuad,
  quadArea,
  quadBounds,
  quadFromSize,
  quadToPoints,
  scaling,
  succeed,
  type Alignment,
  type AlignStage,
  type Frame,
  type Homography,
  type Misalignment,
  type MisalignmentReason,
  type Point,
  type PointPair,
  type Quad,
} from '@stillscan/core';
import { breathe } from './breathe';
import { findCorners } from './corners';
import { readFailure } from './failure';
import { fitWithOutliers } from './fit';
import type { HalfPictures } from './half';
import { createLumaReader, type LumaReader } from './luma';
import { buildPyramid, type Pyramid } from './pyramid';
import { estimateShift } from './shift';
import { createTracker, TRACK_BORDER, type Tracker } from './track';

/** Everything happens at half the size: a quarter of the memory, and tracking stays exact enough. */
const SCALE = 2;

const MAX_POINTS = 400;
/** Points that give the first rough mapping. */
const ROUGH_POINTS = 100;

/** How far a pair may be off to agree with a mapping, in pixels of the half-size picture. */
const ROUGH_THRESHOLD = 3;
const FINE_THRESHOLD = 0.75;

/** Share of the rough points that settles where to start. With fewer, other starts are tried too. */
const ROUGH_AGREEMENT = 0.6;

const MIN_POINTS = 6;
/** Share of the tracked points that have to agree. */
const MIN_AGREEMENT = 0.4;
/** Limits in pixels of the frame. */
const MAX_RESIDUAL = 0.8;
const MAX_UNCERTAINTY = 1.5;

/** How far around the page points may lie, so its corners on the desk are used too. */
const PAGE_MARGIN = 0.02;

interface Reference {
  /** Where the picture's corner lies in the full camera picture, in half-size pixels. */
  readonly offset: Point;
  readonly pyramid: Pyramid;
  readonly points: readonly Point[];
  readonly tracker: Tracker;
  readonly quad: Quad;
  /** Whether that is the page, and not the whole picture for want of it. */
  readonly isQuadKnown: boolean;
  readonly centre: Point;
  readonly radius: number;
}

const offsetOf = (frame: Frame): Point => {
  const { x, y } = frameArea(frame);
  return { x: x / SCALE, y: y / SCALE };
};

const readPyramid = (
  read: LumaReader,
  frame: Frame,
  halves?: Pick<HalfPictures, 'find'>,
): Pyramid => {
  const known = halves?.find(frame);
  if (known) {
    return buildPyramid(known);
  }
  const width = Math.floor(frame.width / SCALE);
  const height = Math.floor(frame.height / SCALE);
  return buildPyramid(
    read(frame, {
      area: { x: 0, y: 0, width: width * SCALE, height: height * SCALE },
      width,
      height,
      sampling: 'average',
    }),
  );
};

const isInsideQuad = (quad: Quad, { x, y }: Point): boolean => {
  const points = quadToPoints(quad);
  return points.every((a, i) => {
    const b = points[(i + 1) % 4];
    return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0;
  });
};

/** A quad grown around its centre. */
const growQuad = (quad: Quad, centre: Point, factor: number): Quad =>
  applyHomographyToQuad(
    composeHomographies(
      [1, 0, -centre.x, 0, 1, -centre.y, 0, 0, 1],
      scaling(factor),
      [1, 0, centre.x, 0, 1, centre.y, 0, 0, 1],
    ),
    quad,
  );

/** Prepares what all frames are compared with. `quad` is in half-size pixels from here on. */
const prepareReference = (
  read: (frame: Frame) => Pyramid,
  frame: Frame,
  pageQuad: Quad | undefined,
): Reference => {
  const pyramid = read(frame);
  const quad = applyHomographyToQuad(
    scaling(1 / SCALE),
    pageQuad ?? quadFromSize(frame),
  );
  const corners = quadToPoints(quad);
  const centre = {
    x: corners.reduce((sum, { x }) => sum + x, 0) / 4,
    y: corners.reduce((sum, { y }) => sum + y, 0) / 4,
  };
  const allowed = growQuad(quad, centre, 1 + 2 * PAGE_MARGIN);
  // Corners are looked for in a smaller picture, which is faster and prefers
  // shapes that survive a little blur.
  const level = Math.min(1, pyramid.length - 1);
  const factor = 2 ** level;
  const points = findCorners(pyramid[level], {
    maxCorners: MAX_POINTS,
    border: TRACK_BORDER,
    isAllowed: (x, y) =>
      isInsideQuad(allowed, { x: x * factor, y: y * factor }),
  }).map(({ x, y }) => ({
    x: Math.floor(x * factor) + 0.5,
    y: Math.floor(y * factor) + 0.5,
  }));
  return {
    offset: offsetOf(frame),
    isQuadKnown: pageQuad !== undefined,
    pyramid,
    points,
    tracker: createTracker(pyramid, points),
    quad,
    centre,
    radius: Math.max(
      ...corners.map((p) => Math.hypot(p.x - centre.x, p.y - centre.y)),
    ),
  };
};

const toPairs = (
  points: readonly Point[],
  places: readonly (Point | undefined)[],
): readonly PointPair[] =>
  points.flatMap((from, i) => {
    const to = places[i];
    return to ? [{ from, to }] : [];
  });

const shiftBy = ({ x, y }: Point): Homography => [1, 0, x, 0, 1, y, 0, 0, 1];

/**
 * Places to start from, the most likely first. None is right every time: the
 * corners may be older than the frame, and the thumbnails can follow a shadow
 * instead of the page. Lazy, because the first one is mostly enough.
 */
const createStarts = (
  { offset, pyramid, quad, isQuadKnown }: Reference,
  frame: Frame,
  framePyramid: Pyramid,
  frameQuad: Quad | undefined,
): readonly (() => Homography | undefined)[] => [
  () =>
    frameQuad && isQuadKnown
      ? homographyBetweenQuads(
          quad,
          applyHomographyToQuad(scaling(1 / SCALE), frameQuad),
        )
      : undefined,
  () => shiftBy(estimateShift(pyramid, framePyramid, quadBounds(quad))),
  () => {
    const to = offsetOf(frame);
    return shiftBy({ x: offset.x - to.x, y: offset.y - to.y });
  },
];

interface RoughMapping {
  readonly homography: Homography;
  readonly agreeing: number;
}

/** Improves a start by the strongest points in the small pictures. */
const improveStart = (
  { points, tracker, centre, radius }: Reference,
  frame: Pyramid,
  start: Homography,
): RoughMapping => {
  const places = tracker.track(
    frame,
    points.map((point, i) =>
      i < ROUGH_POINTS ? applyHomography(start, point) : undefined,
    ),
    { from: Math.min(3, frame.length - 1), to: Math.min(1, frame.length - 1) },
    start,
  );
  const fit = fitWithOutliers(
    toPairs(points, places),
    ROUGH_THRESHOLD,
    centre,
    radius,
  );
  return fit
    ? { homography: fit.homography, agreeing: fit.inlierCount }
    : { homography: start, agreeing: 0 };
};

/** The start that most points agree with after a rough look. */
const roughMapping = (
  reference: Reference,
  starts: readonly (() => Homography | undefined)[],
  frame: Pyramid,
): RoughMapping => {
  const enough =
    ROUGH_AGREEMENT * Math.min(reference.points.length, ROUGH_POINTS);
  let best: RoughMapping | undefined;
  for (const getStart of starts) {
    const start = getStart();
    if (!start) {
      continue;
    }
    const rough = improveStart(reference, frame, start);
    if (!best || rough.agreeing > best.agreeing) {
      best = rough;
    }
    if (best.agreeing >= enough) {
      break;
    }
  }
  return best ?? { homography: IDENTITY_HOMOGRAPHY, agreeing: 0 };
};

const alignFrame = (
  reference: Reference,
  frame: Frame,
  frameQuad: Quad | undefined,
  pyramid: Pyramid,
): Alignment => {
  const { points, tracker, centre, radius, quad } = reference;
  const facts = { features: points.length, tracked: 0, agreeing: 0 };
  if (points.length < MIN_POINTS) {
    return { aligned: false, why: { reason: 'too-few-features', ...facts } };
  }
  const { homography: rough } = roughMapping(
    reference,
    createStarts(reference, frame, pyramid, frameQuad),
    pyramid,
  );
  const pairs = toPairs(
    points,
    tracker.track(
      pyramid,
      points.map((point) => applyHomography(rough, point)),
      { from: Math.min(1, pyramid.length - 1), to: 0 },
      rough,
    ),
  );
  const fit = fitWithOutliers(pairs, FINE_THRESHOLD, centre, radius);
  const refuse = (
    reason: MisalignmentReason,
    more: Partial<Misalignment> = {},
  ): Alignment => {
    const [from, to] = [reference.offset, offsetOf(frame)];
    const seen = quadToPoints(applyHomographyToQuad(rough, quad));
    const moved =
      quadToPoints(quad)
        .map(({ x, y }, i) =>
          Math.hypot(
            seen[i].x + to.x - x - from.x,
            seen[i].y + to.y - y - from.y,
          ),
        )
        .reduce((sum, distance) => sum + distance / 4, 0) * SCALE;
    return {
      aligned: false,
      why: {
        reason,
        ...facts,
        tracked: pairs.length,
        agreeing: fit?.inlierCount ?? 0,
        moved,
        ...more,
      },
    };
  };
  if (
    !fit ||
    fit.inlierCount < MIN_POINTS ||
    fit.inlierCount < MIN_AGREEMENT * pairs.length
  ) {
    return refuse('too-few-matches');
  }
  const residual = fit.residual * SCALE;
  const uncertainty =
    Math.max(...quadToPoints(quad).map(fit.uncertaintyAt)) * SCALE;
  if (residual > MAX_RESIDUAL || uncertainty > MAX_UNCERTAINTY) {
    return refuse('error-too-large', { residual, uncertainty });
  }
  const moved = applyHomographyToQuad(fit.homography, quad);
  const growth = quadArea(moved) / quadArea(quad);
  if (!isValidQuad(moved) || growth < 0.5 || growth > 2) {
    return refuse('moved-too-far', { residual, uncertainty });
  }
  return {
    aligned: true,
    residual,
    referenceToFrame: composeHomographies(
      scaling(1 / SCALE),
      fit.homography,
      scaling(SCALE),
    ),
  };
};

export interface AlignStageOptions {
  /** Half-size pictures that were made earlier. Others are read from the frames. */
  readonly halves?: Pick<HalfPictures, 'find'>;
}

/**
 * The built-in align stage, in plain TypeScript: finds corners on the
 * reference, follows them into each frame (Lucas-Kanade), and fits a
 * homography to the pairs that agree (RANSAC, then least squares).
 *
 * A frame counts as not aligned when too few points agree or when they would
 * leave parts of the page to chance.
 */
export const createAlignStage = ({
  halves,
}: AlignStageOptions = {}): AlignStage => {
  const readLuma = createLumaReader();
  const read = (frame: Frame): Pyramid => readPyramid(readLuma, frame, halves);
  // A running stack asks again and again with the same reference. This keeps
  // what was worked out about it, as long as the frame itself lives.
  const known = new WeakMap<
    Frame,
    { readonly quad?: Quad; readonly prepared: Reference }
  >();
  const prepare = (frame: Frame, quad: Quad | undefined): Reference => {
    const earlier = known.get(frame);
    if (earlier && earlier.quad === quad) {
      return earlier.prepared;
    }
    const prepared = prepareReference(read, frame, quad);
    known.set(frame, { prepared, ...(quad && { quad }) });
    return prepared;
  };
  return async ({ reference, frames, quad, quads }, { signal }) => {
    if (signal.aborted) {
      return fail('aborted');
    }
    try {
      const prepared = prepare(reference, quad);
      const alignments: Alignment[] = [];
      for (const [i, frame] of frames.entries()) {
        await breathe();
        if (signal.aborted) {
          return fail('aborted');
        }
        alignments.push(alignFrame(prepared, frame, quads?.[i], read(frame)));
      }
      return succeed(alignments);
    } catch (error) {
      return readFailure(error);
    }
  };
};
