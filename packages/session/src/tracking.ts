import {
  cornerMovement,
  isValidQuad,
  type Detection,
  type HintCode,
  type Size,
} from '@stillscan/core';
import {
  advanceHint,
  findPageProblems,
  INITIAL_HINT_STATE,
  type HintState,
  type PageProblem,
} from './hints';
import type { SessionSettings } from './settings';
import type { PageSignature } from './signature';
import {
  extendSteadyRun,
  looksDifferent,
  steadyProgress,
  type Sighting,
} from './steadiness';

/** Sightings in a row that have to differ from the captured page, so that one bad detection does not count. */
const MIN_CHANGED_SIGHTINGS = 2;

/** One look at the live picture. */
export interface Observation {
  /** When the frame was taken, in milliseconds. An observation that is not newer than the last one is ignored. */
  readonly time: number;
  /** As the detector gave it. Smoothed corners would hide movement. */
  readonly detection: Detection;
  /** Size of the picture the corners refer to. */
  readonly pictureSize: Size;
  /** `FrameScore.brightness`, measured inside the page. */
  readonly brightness?: number;
  /** Noise of a single frame of this page, `FrameScore.noise`. Left out until one was measured. */
  readonly noise?: number;
  /** See `createPageSignature`. Without it, a page that is swapped quickly in the same spot goes unnoticed. */
  readonly signature?: PageSignature;
}

/** The page of the last capture, as long as it is still there. */
interface CapturedPage extends Pick<Sighting, 'quad' | 'signature'> {
  /** Sightings in a row that differ from it. */
  readonly changes: number;
}

/** What has to be remembered between observations. Internal to the session. */
export interface Tracking {
  readonly time: number;
  /** When a page was last seen, or when the first observation came. */
  readonly lastSeen: number;
  readonly misses: number;
  /** The last sighting, until the page is lost. */
  readonly page?: Sighting;
  readonly problems: readonly PageProblem[];
  readonly hint: HintState;
  /** Sightings of a page without problems that has not moved. */
  readonly steadyRun: readonly Sighting[];
  readonly captured?: CapturedPage;
  /** When the page would have been captured for the first time if it had not moved in the pictures. */
  readonly waiting?: Sighting;
  /** Since when the page has not moved, however long that is. Only for measuring how long people hold still. */
  readonly still?: Sighting;
}

export const INITIAL_TRACKING: Tracking = {
  time: -Infinity,
  lastSeen: -Infinity,
  misses: 0,
  problems: [],
  hint: INITIAL_HINT_STATE,
  steadyRun: [],
};

/**
 * Whether the captured page is still there. It is gone when it was out of
 * sight for long enough, or when what is seen differs twice in a row. With
 * signatures the content decides, so the phone may move freely and a hand or
 * a sheet passing over the page counts as a change. Without them only the
 * position is left.
 */
const updateCaptured = (
  captured: CapturedPage | undefined,
  sighting: Sighting | undefined,
  absentFor: number,
  misses: number,
  { presence, autoCapture }: SessionSettings,
): CapturedPage | undefined => {
  if (
    !captured ||
    (misses >= presence.minMisses && absentFor >= presence.leftAfter)
  ) {
    return undefined;
  }
  if (!sighting) {
    return captured;
  }
  const canCompare = captured.signature && sighting.signature;
  const isChanged = canCompare
    ? looksDifferent(captured, sighting, autoCapture)
    : cornerMovement(captured.quad, sighting.quad) >= autoCapture.cornerChange;
  const changes = isChanged ? captured.changes + 1 : 0;
  return changes >= MIN_CHANGED_SIGHTINGS
    ? undefined
    : { ...captured, changes };
};

/** A page that went this many times the tolerance is being framed anew, which is no trembling. The wait starts over. */
const NEW_FRAMING = 5;

/**
 * Takes in one observation.
 *
 * @param isMoving - Whether the best picture so far is from while the page moved. `undefined` when nobody knows yet.
 */
export const trackObservation = (
  tracking: Tracking,
  { time, detection, pictureSize, brightness, noise, signature }: Observation,
  settings: SessionSettings,
  isMoving: boolean | undefined,
): Tracking => {
  if (time <= tracking.time) {
    return tracking;
  }
  const { presence, hints, autoCapture } = settings;
  const sighting =
    detection.found && isValidQuad(detection.quad)
      ? { time, quad: detection.quad, signature }
      : undefined;
  const misses = sighting ? 0 : tracking.misses + 1;
  const lastSeen =
    sighting || tracking.lastSeen === -Infinity ? time : tracking.lastSeen;
  const absentFor = time - lastSeen;
  const seen = {
    time,
    lastSeen,
    misses,
    captured: updateCaptured(
      tracking.captured,
      sighting,
      absentFor,
      misses,
      settings,
    ),
  };
  if (!sighting) {
    const isLost =
      misses >= presence.minMisses && absentFor >= presence.lostAfter;
    return isLost
      ? {
          ...seen,
          problems: [],
          steadyRun: [],
          still: undefined,
          waiting: undefined,
          hint: advanceHint(tracking.hint, 'no-page', time, hints, lastSeen),
        }
      : { ...tracking, ...seen };
  }
  const problems = findPageProblems(
    { quad: sighting.quad, pictureSize, brightness, noise },
    tracking.problems,
    hints,
  );
  const steadyRun =
    problems.length > 0
      ? []
      : extendSteadyRun(tracking.steadyRun, sighting, autoCapture);
  const { still } = tracking;
  const isStill =
    still !== undefined &&
    cornerMovement(still.quad, sighting.quad) <= autoCapture.tolerance &&
    !looksDifferent(still, sighting, autoCapture);
  const isSteady = steadyProgress(steadyRun, autoCapture) === 1;
  const { waiting } = tracking;
  const isSameFraming =
    waiting !== undefined &&
    problems.length === 0 &&
    cornerMovement(waiting.quad, sighting.quad) <=
      autoCapture.tolerance * NEW_FRAMING;
  const hint: HintCode =
    problems[0] ?? (isSteady && !isMoving ? 'ready' : 'hold-still');
  return {
    ...seen,
    page: sighting,
    problems,
    steadyRun,
    still: problems.length > 0 ? undefined : isStill ? still : sighting,
    waiting: isSameFraming
      ? waiting
      : isSteady && isMoving !== false
        ? sighting
        : undefined,
    hint: advanceHint(tracking.hint, hint, time, hints),
  };
};

/** Whether a page that moves in the pictures, or of which there is none yet, still has to wait for a better one. */
export const isHeldByMovement = (
  { time, waiting }: Tracking,
  { autoCapture }: SessionSettings,
): boolean => !waiting || time - waiting.time < autoCapture.movementLimit;

/** Remembers what is in view as captured, so that it is not captured automatically again. */
export const markCaptured = (tracking: Tracking): Tracking => ({
  ...tracking,
  waiting: undefined,
  captured: tracking.page && {
    quad: tracking.page.quad,
    signature: tracking.page.signature,
    changes: 0,
  },
});

/**
 * After a failed capture the page is still to be captured, but trying again
 * at once would likely fail again. Without the signature, moving is enough.
 */
export const markCaptureFailed = (tracking: Tracking): Tracking => ({
  ...tracking,
  captured: tracking.captured && {
    ...tracking.captured,
    signature: undefined,
  },
});

/** Before a time without observations: where the page is now says nothing about where it is afterwards. */
export const forgetPosition = (tracking: Tracking): Tracking => ({
  ...tracking,
  page: undefined,
  steadyRun: [],
  still: undefined,
  waiting: undefined,
});

/** Forgets the captured page and starts the steady time over. */
export const rearm = (tracking: Tracking): Tracking => ({
  ...tracking,
  captured: undefined,
  steadyRun: [],
  still: undefined,
  waiting: undefined,
});
