import {
  HINT_CODES,
  type HintCode,
  type Quad,
  type Size,
} from '@stillscan/core';
import { pageAreaShare, pageEdgeDistance, pageTilt } from './page-shape';
import type { HintSettings, Threshold } from './settings';

/** What can be wrong with a page that was found. */
export type PageProblem = Exclude<
  HintCode,
  'no-page' | 'hold-longer' | 'hold-still' | 'ready'
>;

/** In the order of `HINT_CODES`, which is their priority. */
const PAGE_PROBLEMS = HINT_CODES.filter(
  (code): code is PageProblem =>
    code !== 'no-page' &&
    code !== 'hold-longer' &&
    code !== 'hold-still' &&
    code !== 'ready',
);

/** A page that was found, with what the hints judge it by. */
export interface PageView {
  readonly quad: Quad;
  readonly pictureSize: Size;
  /** Left out when nobody measured it; then it is never `too-dark`. */
  readonly brightness?: number;
  /** See `Observation.noise`. */
  readonly noise?: number;
}

const isPast = (
  value: number,
  { enter, leave }: Threshold,
  wasPast: boolean,
): boolean => {
  const limit = wasPast ? leave : enter;
  return enter <= leave ? value < limit : value > limit;
};

/** Below this share of the limit a page is too dark, however little noise was measured. */
const DARKEST = 0.5;

/**
 * Everything that is wrong with a page, highest priority first.
 *
 * @param previous - The problems of the sighting before. They end later than they start.
 */
export const findPageProblems = (
  { quad, pictureSize, brightness = Infinity, noise = Infinity }: PageView,
  previous: readonly PageProblem[],
  settings: HintSettings,
): readonly PageProblem[] => {
  const isProblem: Readonly<Record<PageProblem, boolean>> = {
    'too-dark':
      isPast(brightness, settings.brightness, previous.includes('too-dark')) &&
      (noise > settings.clearNoise ||
        brightness < settings.brightness.enter * DARKEST),
    'too-far': isPast(
      pageAreaShare(quad, pictureSize),
      settings.pageArea,
      previous.includes('too-far'),
    ),
    'too-tilted': isPast(
      pageTilt(quad, pictureSize),
      settings.tilt,
      previous.includes('too-tilted'),
    ),
    'page-cut-off': isPast(
      pageEdgeDistance(quad, pictureSize),
      settings.edgeDistance,
      previous.includes('page-cut-off'),
    ),
  };
  return PAGE_PROBLEMS.filter((code) => isProblem[code]);
};

/** The hint on show and the one waiting to replace it. */
export interface HintState {
  readonly shown?: HintCode;
  readonly shownSince: number;
  readonly next?: HintCode;
  readonly nextSince: number;
}

export const INITIAL_HINT_STATE: HintState = { shownSince: 0, nextSince: 0 };

/**
 * Decides which hint shows, given the one that is true now. The first hint
 * shows at once. Another one has to be true for a while, and the current one
 * has to have been readable for a while.
 *
 * @param since - When `hint` became true, if that was before this moment.
 */
export const advanceHint = (
  state: HintState,
  hint: HintCode,
  time: number,
  settings: Pick<HintSettings, 'settleTime' | 'minDuration'>,
  since = time,
): HintState => {
  if (state.shown === undefined) {
    return { shown: hint, shownSince: time, nextSince: time };
  }
  if (state.shown === hint) {
    return state.next === undefined ? state : { ...state, next: undefined };
  }
  const nextSince = state.next === hint ? state.nextSince : since;
  const isDue =
    time - nextSince >= settings.settleTime &&
    time - state.shownSince >= settings.minDuration;
  return isDue
    ? { shown: hint, shownSince: time, nextSince: time }
    : { ...state, next: hint, nextSince };
};
