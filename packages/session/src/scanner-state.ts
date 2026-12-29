import type {
  ErrorCode,
  HintCode,
  PageInfo,
  Quad,
  Size,
} from '@stillscan/core';
import {
  addPage,
  movePage,
  removePage,
  replacePage,
  updatePage,
  type PageChanges,
} from './pages';
import { DEFAULT_SESSION_SETTINGS, type SessionSettings } from './settings';
import { steadyProgress } from './steadiness';
import {
  forgetPosition,
  isHeldByMovement,
  INITIAL_TRACKING,
  markCaptured,
  markCaptureFailed,
  rearm,
  trackObservation,
  type Observation,
  type Tracking,
} from './tracking';

/**
 * What the scanner is doing. `idle` means the camera is off, `starting` that
 * the browser is asking for it, `running` that it looks for a page.
 *
 * A capture has two parts. During `capturing` frames are still needed, so the
 * person has to keep holding still. During `processing` the picture is taken
 * and the page is being made of it: the phone may move, and nothing is
 * detected or collected until the page is ready. The camera keeps running in
 * both.
 */
export type ScannerStatus =
  'idle' | 'starting' | 'running' | 'capturing' | 'processing';

/** The page's corners for drawing over the live picture. */
export interface PageOutline {
  /** The corners, smoothed over time. */
  readonly quad: Quad;
  /** Size of the picture the corners refer to. */
  readonly pictureSize: Size;
}

/** How far the automatic capture is. */
export interface AutoCaptureState {
  /** Whether a steady page is captured by itself. */
  readonly isEnabled: boolean;
  /** How close the next automatic capture is, 0 to 1. It changes with every detection, so a UI should animate in between. */
  readonly progress: number;
  /** The page in view was captured already, or its capture failed: something has to change before the next automatic capture. */
  readonly isWaitingForChange: boolean;
}

/**
 * Everything a UI needs to draw a scanner. Plain, immutable data: as long as
 * nothing changed, it is the same object.
 */
export interface ScannerState {
  /** What the scanner is doing. */
  readonly status: ScannerStatus;
  /** What to do next. Left out while the camera is off, and while a page is being made: then there is nothing to do. */
  readonly hint?: HintCode;
  /** Left out when no page is in view, and while a page is being made. */
  readonly outline?: PageOutline;
  /** How far the automatic capture is. */
  readonly autoCapture: AutoCaptureState;
  /** The pages so far, in order. */
  readonly pages: readonly PageInfo[];
  /** The last failure, until the camera starts or a capture begins. */
  readonly lastError?: ErrorCode;
}

/** The scanner's state and what the session has to remember behind it. */
export interface SessionState {
  readonly scanner: ScannerState;
  readonly tracking: Tracking;
  /** How many captures were started; the last one's id. */
  readonly captureCount: number;
  /** Single frames of the page in view have too much noise, so a capture takes longer. */
  readonly isNoisy: boolean;
  /** The brightness of the picture is changing, so nothing is captured by itself. */
  readonly isLightChanging: boolean;
  /**
   * The best picture so far is from while the page moved. A better one is
   * worth a short wait. `undefined` as long as nobody has measured it, which
   * is worth the same wait: a slow phone needs longer for its first pictures
   * than a page needs to count as steady.
   */
  readonly isMoving: boolean | undefined;
}

export type SessionEvent =
  /** The camera is being started or switched. */
  | { readonly type: 'start-requested' }
  | { readonly type: 'started' }
  /** The camera is off, on request or because of an error. A running capture no longer counts. */
  | { readonly type: 'stopped'; readonly error?: ErrorCode }
  /** Something failed that does not stop the camera, such as a detection or an import. */
  | { readonly type: 'failed'; readonly error: ErrorCode }
  | ({ readonly type: 'observed' } & Observation)
  /** The smoothed corners moved. */
  | { readonly type: 'outline-changed'; readonly outline?: PageOutline }
  | { readonly type: 'auto-capture-set'; readonly isEnabled: boolean }
  /**
   * No observations for a while. Where the page was says nothing about where
   * it is afterwards, so a capture right after the pause must not use it.
   */
  | { readonly type: 'paused' }
  /**
   * Observations go on after a pause, the next one with this time. The pause
   * does not count as absence, so a page that was captured before and is still
   * there stays captured.
   */
  | { readonly type: 'resumed'; readonly time: number }
  /** Whether single frames have too much noise, as far as anybody knows. While that is so, a capture says `hold-longer`. */
  | { readonly type: 'noise-measured'; readonly isNoisy: boolean }
  /** Whether the page moved in the best picture so far, `undefined` when there is none yet. Unless it did not, a steady page waits up to `movementLimit`. */
  | {
      readonly type: 'movement-measured';
      readonly isMoving: boolean | undefined;
    }
  /** Whether the camera is on its way to another exposure. A picture taken then would be too dark or too bright. */
  | { readonly type: 'light-changing'; readonly isChanging: boolean }
  /** What is in view may be captured again, for example for a retake. */
  | { readonly type: 'rearmed' }
  | { readonly type: 'capture-requested' }
  /**
   * The capture with this id has all the frames it needs. No observations
   * until it is over; the next one after that comes with `resumed`, as after
   * a pause.
   */
  | { readonly type: 'picture-taken'; readonly captureId: number }
  /** The capture with this id is over. Report its page with `page-added` or `page-replaced` first. */
  | {
      readonly type: 'capture-ended';
      readonly captureId: number;
      readonly error?: ErrorCode;
    }
  | {
      readonly type: 'page-added';
      readonly page: PageInfo;
      readonly index?: number;
    }
  | {
      readonly type: 'page-replaced';
      readonly id: string;
      readonly page: PageInfo;
    }
  | { readonly type: 'page-removed'; readonly id: string }
  | {
      readonly type: 'page-moved';
      readonly id: string;
      readonly toIndex: number;
    }
  | {
      readonly type: 'page-updated';
      readonly id: string;
      readonly changes: PageChanges;
    }
  | { readonly type: 'pages-cleared' };

/** What the SDK has to do after an event. */
export type SessionEffect =
  | {
      readonly type: 'capture';
      /** To be given back with `picture-taken` and `capture-ended`. */
      readonly captureId: number;
      readonly trigger: 'auto' | 'manual';
      /** Where the page was last seen. Left out when there is none: then the whole picture is taken. */
      readonly quad?: Quad;
      /** Since when the page has not moved, as the time of an observation. For measurements. */
      readonly stillSince?: number;
    }
  /** Pass the ids to `PageStore.release`. */
  | { readonly type: 'release-pages'; readonly ids: readonly string[] };

export interface SessionStep {
  readonly state: SessionState;
  readonly effects: readonly SessionEffect[];
}

export const createSessionState = ({
  isAutoCaptureEnabled = true,
}: { readonly isAutoCaptureEnabled?: boolean } = {}): SessionState => ({
  scanner: {
    status: 'idle',
    autoCapture: {
      isEnabled: isAutoCaptureEnabled,
      progress: 0,
      isWaitingForChange: false,
    },
    pages: [],
  },
  tracking: INITIAL_TRACKING,
  captureCount: 0,
  isNoisy: false,
  isLightChanging: false,
  isMoving: undefined,
});

/** Applies changes, but returns the same object when nothing differs, so subscribers are only told news. */
const patch = <T extends object>(target: T, changes: Partial<T>): T =>
  (Object.keys(changes) as (keyof T)[]).some(
    (key) => !Object.is(target[key], changes[key]),
  )
    ? { ...target, ...changes }
    : target;

/** Progress of a page that is steady while the light still changes, or the picture still moves or was not measured yet. */
const ALMOST = 0.9;

/** Whether the live picture is looked at. */
const isLooking = (status: ScannerStatus): boolean =>
  status === 'running' || status === 'capturing';

/** Brings what subscribers see in line with the tracking. */
const refresh = (
  state: SessionState,
  settings: SessionSettings,
): SessionState => {
  const { scanner, tracking } = state;
  const { status, autoCapture } = scanner;
  const isOn = isLooking(status) || status === 'processing';
  const isWaitingForChange = isOn && tracking.captured !== undefined;
  const canCapture =
    status === 'running' && autoCapture.isEnabled && !isWaitingForChange;
  return patch(state, {
    scanner: patch(scanner, {
      hint:
        status === 'capturing' && state.isNoisy
          ? 'hold-longer'
          : status === 'capturing' && state.isMoving
            ? 'hold-still'
            : isLooking(status)
              ? tracking.hint.shown
              : undefined,
      autoCapture: patch(autoCapture, {
        isWaitingForChange,
        progress: canCapture
          ? Math.min(
              steadyProgress(tracking.steadyRun, settings.autoCapture),
              // Full means that the picture is being taken.
              state.isLightChanging || state.isMoving !== false ? ALMOST : 1,
            )
          : 0,
      }),
    }),
  });
};

const patchScanner = (
  state: SessionState,
  changes: Partial<ScannerState>,
): SessionState => patch(state, { scanner: patch(state.scanner, changes) });

const startCapture = (
  state: SessionState,
  trigger: 'auto' | 'manual',
): SessionStep => {
  const captureId = state.captureCount + 1;
  const { page, still } = state.tracking;
  const quad = page?.quad;
  return {
    state: {
      ...state,
      scanner: patch(state.scanner, {
        status: 'capturing',
        lastError: undefined,
      }),
      tracking: markCaptured(state.tracking),
      captureCount: captureId,
    },
    effects: [
      {
        type: 'capture',
        captureId,
        trigger,
        ...(quad && { quad }),
        ...(still && { stillSince: still.time }),
      },
    ],
  };
};

/** Whether a steady page would be captured by itself if its brightness did not change. */
export const isHeldByLight = (
  { scanner, tracking, isLightChanging }: SessionState,
  settings: SessionSettings = DEFAULT_SESSION_SETTINGS,
): boolean =>
  isLightChanging &&
  scanner.status === 'running' &&
  scanner.autoCapture.isEnabled &&
  tracking.captured === undefined &&
  steadyProgress(tracking.steadyRun, settings.autoCapture) === 1;

/** Changes the page list and releases the pages that are no longer in it. */
const withPages = (
  state: SessionState,
  pages: readonly PageInfo[],
): SessionStep => {
  const kept = new Set(pages.map(({ id }) => id));
  const ids = state.scanner.pages
    .map(({ id }) => id)
    .filter((id) => !kept.has(id));
  return {
    state: patchScanner(state, { pages }),
    effects: ids.length > 0 ? [{ type: 'release-pages', ids }] : [],
  };
};

const step = (
  state: SessionState,
  event: SessionEvent,
  settings: SessionSettings,
): SessionStep => {
  const { scanner, tracking, captureCount } = state;
  const { status, pages } = scanner;
  const only = (next: SessionState): SessionStep => ({
    state: next,
    effects: [],
  });
  switch (event.type) {
    case 'start-requested':
      return only({
        ...state,
        scanner: patch(scanner, {
          status: 'starting',
          outline: undefined,
          lastError: undefined,
        }),
        tracking: INITIAL_TRACKING,
      });
    case 'started':
      // Stopped again before the camera was ready.
      return only(
        status === 'starting'
          ? patchScanner(state, { status: 'running' })
          : state,
      );
    case 'stopped':
      return only({
        ...state,
        scanner: patch(scanner, {
          status: 'idle',
          outline: undefined,
          ...(event.error && { lastError: event.error }),
        }),
        tracking: INITIAL_TRACKING,
      });
    case 'failed':
      return only(patchScanner(state, { lastError: event.error }));
    case 'observed': {
      if (!isLooking(status)) {
        return only(state);
      }
      const tracked = trackObservation(
        tracking,
        event,
        settings,
        state.isMoving,
      );
      const next = patch(state, { tracking: tracked });
      const isDue =
        status === 'running' &&
        scanner.autoCapture.isEnabled &&
        !tracked.captured &&
        !state.isLightChanging &&
        !(state.isMoving !== false && isHeldByMovement(tracked, settings)) &&
        tracked.lastSeen === event.time &&
        tracked !== tracking &&
        steadyProgress(tracked.steadyRun, settings.autoCapture) === 1;
      return isDue ? startCapture(next, 'auto') : only(next);
    }
    case 'outline-changed':
      return only(
        isLooking(status)
          ? patchScanner(state, { outline: event.outline })
          : state,
      );
    case 'auto-capture-set':
      return only(
        scanner.autoCapture.isEnabled === event.isEnabled
          ? state
          : {
              ...state,
              scanner: {
                ...scanner,
                autoCapture: {
                  ...scanner.autoCapture,
                  isEnabled: event.isEnabled,
                },
              },
              // Switching on must not fire at once.
              tracking: { ...tracking, steadyRun: [] },
            },
      );
    case 'paused':
      return only({ ...state, tracking: forgetPosition(tracking) });
    case 'resumed':
      return only({
        ...state,
        tracking: {
          ...tracking,
          lastSeen: event.time,
          misses: 0,
          steadyRun: [],
        },
      });
    case 'noise-measured':
      return only(patch(state, { isNoisy: event.isNoisy }));
    case 'movement-measured':
      return only(patch(state, { isMoving: event.isMoving }));
    case 'light-changing':
      return only(patch(state, { isLightChanging: event.isChanging }));
    case 'rearmed':
      return only({ ...state, tracking: rearm(tracking) });
    case 'capture-requested':
      return status === 'running' ? startCapture(state, 'manual') : only(state);
    case 'picture-taken':
      return only(
        status === 'capturing' && event.captureId === captureCount
          ? {
              ...state,
              scanner: patch(scanner, {
                status: 'processing',
                outline: undefined,
              }),
              tracking: forgetPosition(tracking),
            }
          : state,
      );
    case 'capture-ended':
      // A capture from before a stop or a restart no longer counts.
      return only(
        (status === 'capturing' || status === 'processing') &&
          event.captureId === captureCount
          ? {
              ...state,
              scanner: patch(scanner, {
                status: 'running',
                ...(event.error && { lastError: event.error }),
              }),
              tracking: event.error ? markCaptureFailed(tracking) : tracking,
            }
          : state,
      );
    case 'page-added':
      return withPages(state, addPage(pages, event.page, event.index));
    case 'page-replaced': {
      const replaced = replacePage(pages, event.id, event.page);
      // The old page was removed meanwhile, so nobody wants the new one.
      return replaced === pages
        ? { state, effects: [{ type: 'release-pages', ids: [event.page.id] }] }
        : withPages(state, replaced);
    }
    case 'page-removed':
      return withPages(state, removePage(pages, event.id));
    case 'page-moved':
      return withPages(state, movePage(pages, event.id, event.toIndex));
    case 'page-updated':
      return withPages(state, updatePage(pages, event.id, event.changes));
    case 'pages-cleared':
      return withPages(state, pages.length > 0 ? [] : pages);
  }
};

/**
 * Moves the session on by one event. Pure: time comes with the observations,
 * and what has to happen outside is returned as effects. Events that do not
 * fit the state change nothing.
 */
export const reduceSession = (
  state: SessionState,
  event: SessionEvent,
  settings: SessionSettings = DEFAULT_SESSION_SETTINGS,
): SessionStep => {
  const { state: next, effects } = step(state, event, settings);
  return { state: refresh(next, settings), effects };
};
