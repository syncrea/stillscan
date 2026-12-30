import {
  createCamera,
  DEFAULT_IDEAL_SIZE,
  type Camera,
  type CameraExposure,
  type CameraInfo,
  type ExposureEvent,
  type StartFailureCode,
} from '@stillscan/camera';
import {
  DEFAULT_CAPTURE_SETTINGS,
  DEFAULT_ENHANCEMENT_PRESET,
  fail,
  rotatePageShape,
  succeed,
  toPageRotation,
  validateQuad,
  type Enhancement,
  type ErrorCode,
  type ExportOptions,
  type PageInfo,
  type Result,
  type ScannerError,
  type Size,
} from '@stillscan/core';
import { enhancementSteps } from '@stillscan/imaging';
import {
  createPageStore,
  createSessionSettings,
  createSessionState,
  findPage,
  isHeldByLight,
  reduceSession,
  type Observation,
  type SessionEffect,
  type SessionEvent,
  type ScannerState,
  type SessionState,
} from '@stillscan/session';
import { isAppleEngine, wasGraphicsLost } from './graphics-losses';
import { createLens, type Lens } from './lens';
import { createLive } from './live';
import type {
  CaptureLight,
  CaptureStep,
  ScannerDiagnostic,
  ScannerOptions,
} from './options';
import { createOutline } from './outline';
import {
  isMergingSlow,
  isSlowPhone,
  measureMerging,
  measurePace,
  SPARING_NOISY_LIMIT,
} from './phone-pace';
import { createPictureCodec, openPicture } from './picture-file';
import type {
  CaptureOptions,
  PageFinding,
  RunningCamera,
  Scanner,
  ScannerSnapshot,
} from './scanner';
import { createWorkerLink } from './worker-link';
import { clock } from './worker/clock';
import type { FinishedPicture } from './worker/operations';

/** What has to be remembered about a page to make its image again. */
interface PageRecord {
  readonly frameCount: number;
  readonly focalLength?: number;
}

/** The size and proportions of a page before it is rotated. */
type StraightShape = Pick<PageInfo, 'size' | 'proportions'>;

/** A capture that is going on. */
interface RunningCapture {
  readonly captureId: number;
  readonly controller: AbortController;
  readonly promise: Promise<Result<PageInfo>>;
  /** The collected frames it finishes. */
  collectionId?: number;
  /** When it began, by `clock`. */
  readonly shutter: number;
  /** When the person had to hold still no longer, by `clock`. */
  takenAt?: number;
  /** The page waiting for a retake when it began. */
  readonly retakePageId?: string;
  replacePageId?: string;
  /** How its frames were exposed. */
  exposure: CameraExposure;
}

/** A live picture with less brightness than this is not dark but empty. */
const BLACK_PICTURE = 0.002;

/** What the camera is asked for when memory is short: about 5 megapixels, 200 dpi on A4. */
const LOW_MEMORY_SIZE: Size = { width: 2560, height: 1920 };

/** Milliseconds from a finished page until it is packed as well, where memory is short. */
const PACKING_DELAY = 1000;

/** Milliseconds of black pictures after which the camera is opened again. */
const BLACK_PATIENCE = 1000;

/** Milliseconds after the start when the light is looked for again. Chrome on Android learns of it late. */
const LATE_TORCH = [500, 2000] as const;

/** Frames before the shutter whose light counts. */
const LIGHT_FRAMES = 5;

/** The middle brightness and noise of some frames. */
const middleOf = (
  scores: readonly CaptureStep[],
): Pick<CaptureLight, 'noise' | 'brightness'> => {
  const middle = (name: 'noise' | 'brightness'): number | undefined => {
    const values = scores
      .map((score) => score[name])
      .filter((value) => value !== undefined)
      .sort((a, b) => a - b);
    return values[values.length >> 1];
  };
  const [noise, brightness] = [middle('noise'), middle('brightness')];
  return {
    ...(noise !== undefined && { noise }),
    ...(brightness !== undefined && { brightness }),
  };
};

const READY: PageFinding = { status: 'ready' };
const NOT_LOADED: PageFinding = { status: 'not-loaded' };

/** Milliseconds until the time limit is looked at again. It moves when the noise becomes known. */
const NEXT_LOOK = 30;

/** Detections that are remembered for the timeline of a capture. */
const MAX_DETECTIONS = 500;

/** Why something was aborted, as the signal's reason. */
const abortCode = ({ reason }: AbortSignal): ErrorCode =>
  reason === 'camera-ended' ? 'camera-ended' : 'aborted';

/**
 * Makes a scanner. Nothing is loaded and nobody is asked for the camera
 * before `preload`, `start` or `importImage`.
 *
 * @example
 * ```ts
 * const scanner = createScanner({ model: pageDetector() });
 * scanner.subscribe(({ hint, pages }) => draw(hint, pages));
 * await scanner.start(video);
 * ```
 */
export const createScanner = ({
  model,
  wasmUrl,
  workerUrl,
  camera: cameraSettings,
  capture: captureSettings = {},
  memory = 'auto',
  session: sessionOverrides,
  enhancement: defaultEnhancement = { preset: DEFAULT_ENHANCEMENT_PRESET },
  isAutoCaptureEnabled = true,
  stages = {},
  onDiagnostic,
}: ScannerOptions): Scanner => {
  const settings = createSessionSettings(sessionOverrides);
  const isSlow = (): boolean => memory !== 'high' && isSlowPhone();
  /** Not because of a slow phone: the smaller picture of one was blurred, and took longer to read. */
  const needsSmallPictures = (): boolean =>
    memory === 'low' || wasGraphicsLost();
  const mergesSparingly = (): boolean => memory !== 'high' && isMergingSlow();
  const isMemoryLow = (): boolean => needsSmallPictures() || isSlow();
  const listeners = new Set<(snapshot: ScannerSnapshot) => void>();
  let session: SessionState = createSessionState({ isAutoCaptureEnabled });
  /** What subscribers see besides the session. */
  let extras: Omit<ScannerSnapshot, keyof ScannerState | 'lastFailure'> = {
    pictureProgress: 0,
    pageFinding: stages.detect ? READY : NOT_LOADED,
    isPaused: false,
    isImporting: false,
  };
  /** The details of the session's last error. */
  let lastFailure: ScannerError | undefined;
  let snapshot: ScannerSnapshot = { ...session.scanner, ...extras };
  let isDisposed = false;

  let camera: Camera | undefined;
  let cameraVideo: HTMLVideoElement | undefined;
  /** Tells the newest start from earlier ones that are still on their way. */
  let startCount = 0;
  /** The same for loading the model. */
  let loadCount = 0;
  /** Since when the live pictures are black, by `clock`. */
  let blackSince: number | undefined;
  let hasSeenLight = false;
  let graphicsLosses = 0;
  let lens: Lens = createLens();
  let running: RunningCapture | undefined;
  let nextReplacePageId: string | undefined;
  /** The next observation is the first one after a pause, or after a page was made. */
  let isAfterPause = false;
  /** What to add to an observation's time to get the time by `clock`. */
  let clockOffset = 0;
  /** The latest detections, for the timeline. */
  let detections: readonly CaptureStep[] = [];
  /** The page of the last capture, as long as the camera may still show it. */
  let lastCapturedId: string | undefined;

  const records = new Map<string, PageRecord>();
  /** Kept, because inverting a ratio twice does not always give the same number. */
  const straightShapes = new Map<string, StraightShape>();
  let pageCount = 0;
  let importCount = 0;
  /** The last piece of work on each page. They run one after the other, each on what the one before left. */
  const turns = new Map<string, Promise<unknown>>();

  const tell = (diagnostic: ScannerDiagnostic): void =>
    onDiagnostic?.(diagnostic);
  const reportProblem = (
    step: string,
    code?: ErrorCode,
    detail?: string,
  ): void =>
    tell({
      type: 'problem',
      step,
      ...(code && { code }),
      ...(detail !== undefined && { detail }),
    });

  const publish = (): void => {
    const { scanner } = session;
    const { lastError } = scanner;
    if (lastError === undefined) {
      lastFailure = undefined;
    } else if (lastFailure?.code !== lastError) {
      lastFailure = { code: lastError } as ScannerError;
    }
    const next: ScannerSnapshot = {
      ...scanner,
      ...extras,
      ...(lastFailure && { lastFailure }),
    };
    const keys = Object.keys({
      ...next,
      ...snapshot,
    }) as (keyof ScannerSnapshot)[];
    if (
      isDisposed ||
      keys.every((key) => Object.is(next[key], snapshot[key]))
    ) {
      return;
    }
    snapshot = next;
    listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch (error) {
        // A bug of the app. It shows up in the console, but must not stop the scanner.
        queueMicrotask(() => {
          throw error;
        });
      }
    });
  };

  const setExtras = (changes: Partial<typeof extras>): void => {
    extras = { ...extras, ...changes };
    publish();
  };

  /** Reports a failure that does not stop the camera. */
  const dispatchFailure = (error: ScannerError): void => {
    lastFailure = error;
    dispatch({ type: 'failed', error: error.code });
  };

  const link = createWorkerLink({
    model,
    ...(wasmUrl !== undefined && { wasmUrl }),
    ...(workerUrl !== undefined && { workerUrl }),
    capture: captureSettings,
    isMemoryLow: needsSmallPictures,
    isSlowPhone: isSlow,
    mergesSparingly,
    stages,
    onProgress: (progress) => live.takeProgress(progress),
    onTaken: ({ collectionId }) => {
      // A capture from before a stop or a restart is no longer running.
      if (running?.collectionId === collectionId) {
        markTaken(running);
      }
    },
    onProblem: ({ step, detail }) => reportProblem(step, undefined, detail),
    onLoading: ({ progress }) => {
      if (extras.pageFinding.status === 'loading') {
        setExtras({
          pageFinding: {
            status: 'loading',
            ...(progress !== undefined && { progress }),
          },
        });
      }
    },
    onTrouble: ({ type }) => {
      if (type === 'graphics-lost') {
        graphicsLosses++;
        tell({ type, count: graphicsLosses });
      } else {
        camera?.reportBlack();
      }
    },
    onModelLoaded: (timings) => tell({ type: 'model-loaded', ...timings }),
    onBroken: (role, detail) => {
      reportProblem(`worker (${role})`, 'worker-failed', detail);
      if (isDisposed) {
        return;
      }
      if (role === 'finder') {
        live.setDetecting(false);
        // What it said last is not known any more.
        dispatch({ type: 'paused' });
        setExtras({ pageFinding: stages.detect ? READY : NOT_LOADED });
      } else if (!running) {
        // The frames that were collected went down with the worker.
        live.reset();
      }
      dispatchFailure({
        code: 'worker-failed',
        ...(detail !== undefined && { detail }),
      });
      if (role === 'finder' && camera?.isRunning) {
        void prepareDetection();
      }
    },
  });
  const store = createPageStore({
    codec: createPictureCodec(link),
    maxRawPages: () => (packsAll() ? 0 : 1),
  });

  const outline = createOutline({
    onChange: (next) =>
      dispatch({ type: 'outline-changed', ...(next && { outline: next }) }),
    isSlow,
  });

  const live = createLive({
    link,
    settings,
    framesFrom: () => camera?.exposureValidFrom() ?? -Infinity,
    exposureTime: () => camera?.exposure().exposureTime,
    session: () => session,
    isSlow,
    onDetection: (
      observation,
      { start, milliseconds, pictureBrightness },
      roundTrip,
    ) => {
      if (extras.isPaused) {
        return;
      }
      const takenAt = clock() - roundTrip;
      clockOffset = takenAt - observation.time;
      detections = [
        ...detections.slice(1 - MAX_DETECTIONS),
        { step: 'detect', worker: 'finder', start, duration: milliseconds },
      ];
      if (isAfterPause) {
        isAfterPause = false;
        dispatch({ type: 'resumed', time: observation.time });
      }
      refreshCamera();
      watchForBlack(pictureBrightness);
      const { detection, pictureSize } = observation;
      if (detection.found) {
        lens.add(detection.quad, pictureSize);
      }
      outline.update(detection, pictureSize);
      tell({
        type: 'detection',
        found: detection.found,
        milliseconds,
        roundTrip,
      });
      if (memory !== 'high' && measurePace(milliseconds)) {
        relax();
      }
      const { noise } = live.collected();
      const isTrueLight = followLight(takenAt, observation, pictureBrightness);
      dispatch({
        type: 'observed',
        ...observation,
        ...(noise !== undefined && { noise }),
        // A picture on its way to another exposure looks too dark, or like another page.
        ...(!isTrueLight && { brightness: undefined, signature: undefined }),
      });
      live.follow();
    },
    onFailure: (code, detail) => {
      reportProblem('detection', code, detail);
      // A broken worker is reported once, by the link.
      if (code !== 'worker-failed' && code !== 'aborted') {
        dispatchFailure({
          code,
          ...(detail !== undefined && { detail }),
        } as ScannerError);
      }
    },
    onProgress: (pictureProgress) => setExtras({ pictureProgress }),
    onNoise: (isNoisy) => {
      if (session.isNoisy !== isNoisy) {
        dispatch({ type: 'noise-measured', isNoisy });
      }
    },
    onMovement: (isMoving) => {
      if (session.isMoving !== isMoving) {
        dispatch({ type: 'movement-measured', isMoving });
      }
    },
  });

  /** The phone turned out to be slow. The camera gives smaller pictures when it is opened the next time. */
  function relax(): void {
    tell({ type: 'slow-phone' });
    void link.call('relax', { isSlowPhone: true });
    // What was collected so far was meant to be merged.
    live.dropFrames();
  }

  /**
   * Notices when a camera that showed something shows nothing at all any more.
   * Safari goes on with black frames after it lost its pictures.
   */
  function watchForBlack(brightness: number | undefined): void {
    if (brightness === undefined || brightness >= BLACK_PICTURE) {
      hasSeenLight ||= brightness !== undefined;
      blackSince = undefined;
      return;
    }
    blackSince ??= clock();
    if (hasSeenLight && clock() - blackSince >= BLACK_PATIENCE) {
      blackSince = undefined;
      camera?.reportBlack();
    }
  }

  /**
   * Lets the exposure limit follow the light, and holds the automatic capture
   * while it does. Not during a capture: all its frames are exposed alike.
   *
   * @param takenAt - When the frame was handed out, by `clock`.
   * @returns Whether the frame shows the exposure that is set.
   */
  function followLight(
    takenAt: number,
    { brightness }: Observation,
    picture: number | undefined,
  ): boolean {
    if (!camera) {
      return true;
    }
    if (!running && picture !== undefined) {
      const { isWaitingForChange } = session.scanner.autoCapture;
      camera.measureLight({
        at: takenAt,
        picture,
        demand: isWaitingForChange
          ? 'none'
          : isHeldByLight(session, settings)
            ? 'waiting'
            : 'aiming',
        ...(brightness !== undefined && { page: brightness }),
      });
    }
    const isChanging = camera.isExposureChanging();
    if (session.isLightChanging !== isChanging) {
      dispatch({ type: 'light-changing', isChanging });
    }
    return takenAt >= camera.exposureValidFrom();
  }

  const onExposure = (event: ExposureEvent): void => {
    if (event.type === 'given-up') {
      const { reason, detail } = event;
      tell({
        type: 'exposure-given-up',
        reason,
        ...(detail !== undefined && { detail }),
      });
    } else {
      const { exposure, light } = event;
      tell({
        type: 'exposure',
        ...exposure,
        ...(light !== undefined && { light }),
      });
    }
    live.dropFrames();
  };

  /** The person need not hold still any more. The worker and the page's own clock may both say so. */
  function markTaken(capture: RunningCapture): void {
    if (running !== capture || capture.takenAt !== undefined) {
      return;
    }
    capture.takenAt = clock();
    capture.exposure = camera?.exposure() ?? capture.exposure;
    live.endFrames();
    isAfterPause = true;
    dispatch({ type: 'picture-taken', captureId: capture.captureId });
    outline.clear();
  }

  /**
   * Keeps to the time limit, whatever the worker is busy with: a frame that is
   * on its way to it was taken already. Only without any frame there is
   * nothing to do but wait.
   */
  function watchHold(capture: RunningCapture): void {
    if (running !== capture || capture.takenAt !== undefined) {
      return;
    }
    const { hasFrames, isReady, isNoisy } = live.collected();
    const { timeLimit, noisyTimeLimit } = {
      ...DEFAULT_CAPTURE_SETTINGS,
      ...(mergesSparingly() && { noisyTimeLimit: SPARING_NOISY_LIMIT }),
      ...captureSettings,
    };
    const left =
      capture.shutter + (isNoisy ? noisyTimeLimit : timeLimit) - clock();
    if (hasFrames && (isReady || left <= 0)) {
      markTaken(capture);
    } else {
      setTimeout(
        () => watchHold(capture),
        left > 0 ? Math.min(left, NEXT_LOOK) : NEXT_LOOK,
      );
    }
  }

  /** Moves the session on, does what follows from it, and tells the subscribers. */
  function dispatch(event: SessionEvent): void {
    if (isDisposed) {
      return;
    }
    const { state, effects } = reduceSession(session, event, settings);
    session = state;
    effects.forEach(perform);
    publish();
  }

  function perform(effect: SessionEffect): void {
    if (effect.type === 'release-pages') {
      store.release(effect.ids);
      effect.ids.forEach((id) => {
        records.delete(id);
        straightShapes.delete(id);
        turns.delete(id);
      });
      if (
        extras.retakePageId !== undefined &&
        effect.ids.includes(extras.retakePageId)
      ) {
        extras = { ...extras, retakePageId: undefined };
      }
      return;
    }
    // Before the first frame of it is taken.
    camera?.settleExposure();
    const controller = new AbortController();
    const replacePageId = nextReplacePageId ?? extras.retakePageId;
    const capture: RunningCapture = {
      captureId: effect.captureId,
      controller,
      shutter: clock(),
      exposure: camera?.exposure() ?? { mode: 'automatic' },
      // Starts in a later task, when `running` is set and the subscribers know.
      promise: Promise.resolve().then(() => takePicture(effect, capture)),
      ...(extras.retakePageId !== undefined && {
        retakePageId: extras.retakePageId,
      }),
      ...(replacePageId !== undefined && { replacePageId }),
    };
    nextReplacePageId = undefined;
    running = capture;
    // At once: the session counts the page as captured from now on, and
    // `live.follow` would throw away what was collected of it.
    capture.collectionId = live.beginCapture(effect.quad);
  }

  /** Loads the model unless it is there, and tells subscribers how that goes. */
  const loadFinding = async (): Promise<Result<undefined>> => {
    loadCount++;
    const thisLoad = loadCount;
    if (extras.pageFinding.status !== 'ready') {
      setExtras({
        pageFinding:
          extras.pageFinding.status === 'loading'
            ? extras.pageFinding
            : { status: 'loading' },
      });
    }
    const loaded = await link.loadDetector();
    if (loaded.success) {
      live.setDetecting(true);
      setExtras({ pageFinding: READY });
    } else if (loaded.error.code !== 'aborted') {
      const { code, detail } = loaded.error;
      reportProblem('model', code, detail);
      // A newer attempt may be under way, after the worker broke in this one.
      if (thisLoad === loadCount) {
        setExtras({ pageFinding: { status: 'failed', error: loaded.error } });
      }
    }
    return loaded;
  };

  const prepareDetection = async (): Promise<void> => {
    const loaded = await loadFinding();
    if (!loaded.success && loaded.error.code !== 'aborted') {
      dispatchFailure(loaded.error);
    }
  };

  const prepareMaker = (): void =>
    void link
      .prepareMaker(enhancementSteps(defaultEnhancement))
      // Nothing is lost but the head start.
      .catch((error: unknown) =>
        reportProblem('prepare', undefined, String(error)),
      );

  const preload: Scanner['preload'] = async () => {
    if (isDisposed) {
      return fail('aborted', 'the scanner was disposed');
    }
    link.forgetFailures();
    prepareMaker();
    return loadFinding();
  };

  /** Puts a finished picture into the store and the page list. */
  const addPage = (
    picture: FinishedPicture,
    source: PageInfo['source'],
    record: PageRecord,
    replacePageId: string | undefined,
  ): Result<PageInfo> => {
    pageCount++;
    const id = `page-${pageCount}`;
    const { width, height } = picture.image;
    const shape: StraightShape = {
      proportions: picture.proportions,
      size: { width, height },
    };
    const page: PageInfo = {
      id,
      source,
      isDetected: picture.isDetected,
      quad: picture.quad,
      sourceSize: {
        width: picture.source.width,
        height: picture.source.height,
      },
      rotation: 0,
      ...shape,
      enhancement: defaultEnhancement,
    };
    records.set(id, record);
    straightShapes.set(id, shape);
    store.put(id, {
      source: picture.source,
      straightened: picture.straightened,
      image: picture.image,
    });
    dispatch(
      replacePageId === undefined
        ? { type: 'page-added', page }
        : { type: 'page-replaced', id: replacePageId, page },
    );
    // The page to replace may have been removed in the meantime.
    return findPage(session.scanner.pages, id);
  };

  /**
   * The latest page takes about 100 MB as pixels while the next one is made.
   * iPhones do not say how much they have, so there it never stays.
   */
  const packsAll = (): boolean => isMemoryLow() || isAppleEngine();

  const compact = async (): Promise<void> => {
    if (packsAll()) {
      // What an app does right after a page, like showing it, comes first.
      await new Promise((resolve) => setTimeout(resolve, PACKING_DELAY));
      if (isDisposed) {
        return;
      }
    }
    const compacted = await store.compact();
    if (!isDisposed) {
      if (!compacted.success) {
        const { code, detail } = compacted.error;
        reportProblem('compact', code, detail);
      }
      tell({ type: 'memory', pageBytes: store.byteSize() });
    }
  };

  /** An exception is a bug, but it must not leave the scanner capturing forever. */
  const guard = async <T>(
    code: ErrorCode,
    work: () => Promise<Result<T>>,
  ): Promise<Result<T>> => {
    try {
      return await work();
    } catch (error) {
      const detail =
        error instanceof Error ? (error.stack ?? error.message) : String(error);
      return { success: false, error: { code, detail } } as Result<T>;
    }
  };

  const takePicture = async (
    {
      captureId,
      quad,
      trigger,
      stillSince,
    }: Extract<SessionEffect, { readonly type: 'capture' }>,
    capture: RunningCapture,
  ): Promise<Result<PageInfo>> => {
    const { signal } = capture.controller;
    const { shutter } = capture;
    const size = camera?.size;
    const focalLength = size && lens.focalLength(size);
    const optional = focalLength !== undefined && { focalLength };

    const work = async (): Promise<Result<PageInfo>> => {
      const { collectionId } = capture;
      if (signal.aborted || collectionId === undefined) {
        return fail('aborted');
      }
      watchHold(capture);
      const taken = await link.call(
        'capture',
        {
          collectionId,
          shutter,
          isTaken: capture.takenAt !== undefined,
          steps: enhancementSteps(defaultEnhancement),
          ...(quad && { quad }),
          ...optional,
        },
        { signal },
      );
      if (!taken.success) {
        return taken;
      }
      const { origin, framesSeen, collectTime, timeline, ...picture } =
        taken.value;
      if (memory !== 'high' && measureMerging(origin, timeline)) {
        void link.call('relax', { isSlowPhone: false });
      }
      const added = addPage(
        picture,
        { type: 'camera', capture: origin },
        { frameCount: origin.frameCount, ...optional },
        capture.replacePageId,
      );
      if (added.success) {
        lastCapturedId = added.value.id;
        // One that was asked for meanwhile is for the next capture.
        if (extras.retakePageId === capture.retakePageId) {
          setExtras({ retakePageId: undefined });
        }
      }
      // On a slow phone the first frame may only be looked at after the shutter.
      const first = Math.min(
        timeline[0]?.start ?? shutter,
        stillSince === undefined ? shutter : stillSince + clockOffset,
      );
      const scores = timeline.filter(({ step }) => step === 'score');
      const { mode: exposureMode, ...exposure } = capture.exposure;
      tell({
        type: 'capture',
        trigger,
        origin,
        framesSeen,
        light: {
          ...middleOf(scores.slice(-LIGHT_FRAMES)),
          exposureMode,
          ...exposure,
        },
        ...(stillSince !== undefined && {
          held: shutter - (stillSince + clockOffset),
        }),
        taken: (capture.takenAt ?? clock()) - shutter,
        total: clock() - shutter,
        brightness: picture.brightness,
        steps: { collect: collectTime, ...picture.timings },
        timeline: [
          ...detections.filter((step) => step.start + step.duration >= first),
          ...timeline,
        ]
          .map((step) => ({ ...step, start: step.start - shutter }))
          .sort((a, b) => a.start - b.start),
      });
      detections = [];
      return added;
    };

    let result = await guard('capture-failed', work);
    if (!result.success && signal.aborted) {
      result = {
        success: false,
        error: { code: abortCode(signal) },
      } as Result<PageInfo>;
    }
    if (running === capture) {
      running = undefined;
      live.endCapture();
      // Told together with the end of the capture, so that no meter drops before it.
      extras = { ...extras, pictureProgress: 0 };
      if (!result.success) {
        lastFailure = result.error;
      }
    }
    if (!result.success) {
      reportProblem('capture', result.error.code, result.error.detail);
    }
    dispatch({
      type: 'capture-ended',
      captureId,
      ...(!result.success && { error: result.error.code }),
    });
    if (result.success) {
      void compact();
    }
    return result;
  };

  /** Ends everything that needs the camera. The worker and the pages stay. */
  const endLive = (reason: 'aborted' | 'camera-ended'): void => {
    running?.controller.abort(reason);
    running = undefined;
    live.setPaused(false);
    live.reset();
    outline.clear();
    isAfterPause = false;
    setExtras({ isPaused: false, camera: undefined });
  };

  /** Brings what subscribers know about the camera up to date. */
  function refreshCamera(changes: Partial<RunningCamera> = {}): void {
    const known = extras.camera;
    if (!known || !camera?.isRunning) {
      return;
    }
    const next = { ...known, hasTorch: camera.hasTorch(), ...changes };
    if (
      (Object.keys(next) as (keyof RunningCamera)[]).some(
        (key) => next[key] !== known[key],
      )
    ) {
      setExtras({ camera: next });
    }
  }

  /** One camera per video element; it stays when only the device changes. */
  const cameraFor = (video: HTMLVideoElement): Camera => {
    if (camera && cameraVideo === video) {
      return camera;
    }
    camera?.stop();
    const created = createCamera({
      video,
      ...cameraSettings,
      // Asked again whenever the camera is opened.
      idealSize: () => {
        const wanted = cameraSettings?.idealSize ?? DEFAULT_IDEAL_SIZE;
        return needsSmallPictures() && wanted.width > LOW_MEMORY_SIZE.width
          ? LOW_MEMORY_SIZE
          : wanted;
      },
      onExposure,
      onEnded: () => {
        endLive('camera-ended');
        dispatch({ type: 'stopped', error: 'camera-ended' });
      },
      onSizeChange: (size) => {
        // Frames of an upright and of a turned phone do not fit together.
        if (!running) {
          live.reset();
        }
        outline.clear();
        refreshCamera({ size });
      },
      onRenewed: (reason) => {
        if (!running) {
          live.reset();
        }
        outline.clear();
        refreshCamera({ isTorchOn: false });
        tell({ type: 'camera-restarted', reason });
      },
      onTurnFound: (found) => tell({ type: 'frames-turned', ...found }),
    });
    created.watch({ onFrame: live.onFrame, isReady: live.isReady });
    camera = created;
    cameraVideo = video;
    return created;
  };

  const start: Scanner['start'] = async (video, { deviceId } = {}) => {
    if (isDisposed) {
      return fail('aborted', 'the scanner was disposed');
    }
    startCount++;
    const thisStart = startCount;
    endLive('aborted');
    lens = createLens();
    hasSeenLight = false;
    blackSince = undefined;
    lastCapturedId = undefined;
    link.forgetFailures();
    dispatch({ type: 'start-requested' });
    // Side by side, so that the live picture does not wait for the model.
    void prepareDetection();
    prepareMaker();
    const started: Result<CameraInfo, StartFailureCode> =
      await cameraFor(video).start(deviceId);
    if (thisStart !== startCount || isDisposed) {
      return started.success ? fail('aborted') : started;
    }
    if (!started.success) {
      lastFailure = started.error as ScannerError;
      dispatch({
        type: 'stopped',
        ...(started.error.code !== 'aborted' && { error: started.error.code }),
      });
      return started;
    }
    const { size, deviceId: opened } = started.value;
    setExtras({
      camera: {
        ...(opened !== undefined && { deviceId: opened }),
        size,
        hasTorch: camera?.hasTorch() ?? false,
        isTorchOn: false,
      },
    });
    dispatch({ type: 'started' });
    // Without a model no detection would ask again.
    LATE_TORCH.forEach((delay) => setTimeout(refreshCamera, delay));
    return succeed({ size });
  };

  const stop = (): void => {
    startCount++;
    endLive('aborted');
    camera?.stop();
    dispatch({ type: 'stopped' });
  };

  const requirePage = (id: string | undefined): Result<undefined> => {
    if (isDisposed) {
      return fail('aborted', 'the scanner was disposed');
    }
    const found =
      id === undefined
        ? succeed(undefined)
        : findPage(session.scanner.pages, id);
    return found.success ? succeed(undefined) : found;
  };

  const capture: Scanner['capture'] = async ({
    replacePageId,
  }: CaptureOptions = {}) => {
    const known = requirePage(replacePageId);
    if (!known.success) {
      return known;
    }
    if (running && session.scanner.status !== 'running') {
      // The automatic capture was a moment faster. It is the one that was wanted.
      if (replacePageId !== undefined) {
        running.replacePageId = replacePageId;
      }
      return running.promise;
    }
    if (session.scanner.status !== 'running' || extras.isPaused) {
      return fail('not-running');
    }
    nextReplacePageId = replacePageId;
    dispatch({ type: 'capture-requested' });
    return running?.promise ?? fail('not-running');
  };

  const importImage: Scanner['importImage'] = async (
    file,
    { replacePageId } = {},
  ) => {
    const known = requirePage(replacePageId);
    if (!known.success) {
      return known;
    }
    const start = performance.now();
    importCount++;
    setExtras({ isImporting: true });
    const result = await guard('image-unreadable', async () => {
      const loading = loadFinding();
      const opened = await openPicture(file);
      if (!opened.success) {
        return opened;
      }
      const loaded = await loading;
      if (!loaded.success) {
        // The photo is still good for a page, only without its corners.
        dispatchFailure(loaded.error);
      }
      const made = await link.call('importPicture', {
        frame: opened.value,
        steps: enhancementSteps(defaultEnhancement),
      });
      if (!made.success) {
        return made;
      }
      const { timings } = made.value;
      const added = addPage(
        made.value,
        { type: 'import' },
        { frameCount: 1 },
        replacePageId,
      );
      tell({
        type: 'import',
        total: performance.now() - start,
        steps: timings,
      });
      return added;
    });
    importCount--;
    setExtras({ isImporting: importCount > 0 });
    if (isDisposed) {
      return fail('aborted', 'the scanner was disposed');
    }
    if (result.success) {
      void compact();
    } else {
      reportProblem('import', result.error.code, result.error.detail);
      dispatchFailure(result.error);
    }
    return result;
  };

  /** Runs work on a page after the work before it. */
  const inTurn = async <T>(
    id: string,
    code: ErrorCode,
    work: (page: PageInfo, record: PageRecord) => Promise<Result<T>>,
  ): Promise<Result<T>> => {
    const known = requirePage(id);
    if (!known.success) {
      return known;
    }
    const before = turns.get(id);
    const turn = (async (): Promise<Result<T>> => {
      await before;
      return guard(code, async () => {
        const page = findPage(session.scanner.pages, id);
        const record = records.get(id);
        if (!page.success || !record) {
          return fail('unknown-page');
        }
        return work(page.value, record);
      });
    })();
    turns.set(id, turn);
    const result = await turn;
    if (isDisposed) {
      return fail('aborted', 'the scanner was disposed');
    }
    if (!result.success) {
      reportProblem('page', result.error.code, result.error.detail);
    }
    return result;
  };

  const setCorners: Scanner['setCorners'] = (pageId, quad) =>
    inTurn(pageId, 'invalid-corners', async (page, record) => {
      const valid = validateQuad(quad);
      if (!valid.success) {
        return valid;
      }
      const start = performance.now();
      const made = await store.use(pageId, 'source', (frame) =>
        link.call(
          'straighten',
          { frame, quad, steps: enhancementSteps(page.enhancement), ...record },
          { keepFrames: true },
        ),
      );
      if (!made.success) {
        return made;
      }
      const { straightened, image, proportions, timings } = made.value;
      const { width, height } = image;
      if (!store.update(pageId, { straightened, image })) {
        return fail('unknown-page');
      }
      const shape: StraightShape = { proportions, size: { width, height } };
      straightShapes.set(pageId, shape);
      dispatch({
        type: 'page-updated',
        id: pageId,
        // Somebody has shown where the page is, so it is no longer the whole picture.
        changes: {
          quad,
          ...rotatePageShape(shape, page.rotation),
          isDetected: true,
        },
      });
      tell({
        type: 'corners',
        total: performance.now() - start,
        steps: timings,
      });
      return findPage(session.scanner.pages, pageId);
    });

  const setEnhancement: Scanner['setEnhancement'] = (
    pageId,
    enhancement: Enhancement,
  ) =>
    inTurn(pageId, 'export-failed', async (_, { frameCount }) => {
      const start = performance.now();
      const made = await store.use(pageId, 'straightened', (frame) =>
        link.call(
          'enhance',
          { frame, steps: enhancementSteps(enhancement), frameCount },
          { keepFrames: true },
        ),
      );
      if (!made.success) {
        return made;
      }
      const { image, milliseconds } = made.value;
      if (!store.update(pageId, { image })) {
        return fail('unknown-page');
      }
      dispatch({ type: 'page-updated', id: pageId, changes: { enhancement } });
      tell({
        type: 'enhancement',
        total: performance.now() - start,
        steps: { enhance: milliseconds },
      });
      return findPage(session.scanner.pages, pageId);
    });

  /**
   * Only remembers the rotation. The kept pictures stay as they are, and
   * `exportPage` rotates what it writes. It still waits for its turn, because
   * new corners bring another size.
   */
  const setRotation: Scanner['setRotation'] = (pageId, wanted) =>
    inTurn(pageId, 'export-failed', async () => {
      const rotation = toPageRotation(wanted);
      if (rotation === undefined) {
        return fail(
          'export-failed',
          `a page can be rotated by 0, 90, 180 or 270 degrees, not by ${String(wanted)}`,
        );
      }
      const shape = straightShapes.get(pageId);
      if (!shape) {
        return fail('unknown-page');
      }
      dispatch({
        type: 'page-updated',
        id: pageId,
        changes: { rotation, ...rotatePageShape(shape, rotation) },
      });
      return findPage(session.scanner.pages, pageId);
    });

  const exportSlot = (
    pageId: string,
    slot: 'source' | 'image',
    options: Partial<ExportOptions> = {},
  ): Promise<Result<Blob>> =>
    inTurn(pageId, 'export-failed', async ({ rotation }) => {
      const start = performance.now();
      const written = await store.use(pageId, slot, (frame) =>
        link.call(
          'write',
          {
            frame,
            options: {
              ...options,
              format: options.format ?? 'jpeg',
              // Corners are drawn on the source, so it stays as it is.
              rotation: slot === 'image' ? rotation : 0,
            },
          },
          { keepFrames: true },
        ),
      );
      if (written.success) {
        tell({
          type: 'export',
          total: performance.now() - start,
          byteSize: written.value.size,
        });
      }
      return written;
    });

  /** The page in view may be scanned again when what was taken from it is gone. */
  const rearmIfGone = (): void => {
    if (
      lastCapturedId !== undefined &&
      !session.scanner.pages.some(({ id }) => id === lastCapturedId)
    ) {
      lastCapturedId = undefined;
      dispatch({ type: 'rearmed' });
    }
  };

  return {
    get snapshot() {
      return snapshot;
    },
    subscribe: (listener) => {
      // A function of its own, so that the same one can subscribe twice.
      const own = (next: ScannerSnapshot): void => listener(next);
      listeners.add(own);
      return () => void listeners.delete(own);
    },
    preload,
    start,
    stop,
    listCameras: async () => {
      const source =
        camera ?? createCamera({ video: document.createElement('video') });
      try {
        return await source.listDevices();
      } catch {
        // Browsers refuse where a policy forbids the camera. Then there is none to choose.
        return [];
      }
    },
    get hasTorch() {
      return camera?.hasTorch() ?? false;
    },
    setTorch: async (isOn) => {
      const result = camera ? await camera.setTorch(isOn) : fail('not-running');
      if (result.success) {
        refreshCamera({ isTorchOn: result.value });
      }
      return result;
    },
    capture,
    setAutoCapture: (isEnabled) =>
      dispatch({ type: 'auto-capture-set', isEnabled }),
    setRetake: (retakePageId) => {
      if (isDisposed) {
        return;
      }
      if (retakePageId === undefined) {
        setExtras({ retakePageId });
      } else if (findPage(session.scanner.pages, retakePageId).success) {
        setExtras({ retakePageId });
        dispatch({ type: 'rearmed' });
      }
    },
    pause: () => {
      if (extras.isPaused || !camera?.isRunning || !extras.camera) {
        return;
      }
      live.setPaused(true);
      // A running capture is what the person wanted; it still gets its frames.
      if (!running) {
        live.reset();
      }
      outline.clear();
      dispatch({ type: 'paused' });
      setExtras({ isPaused: true });
    },
    resume: () => {
      if (extras.isPaused) {
        live.setPaused(false);
        isAfterPause = true;
        setExtras({ isPaused: false });
      }
    },
    importImage,
    setCorners,
    setEnhancement,
    setRotation,
    movePage: (id, toIndex) => dispatch({ type: 'page-moved', id, toIndex }),
    removePage: (id) => {
      dispatch({ type: 'page-removed', id });
      rearmIfGone();
    },
    clearPages: () => {
      dispatch({ type: 'pages-cleared' });
      rearmIfGone();
    },
    exportPage: (pageId, options) => exportSlot(pageId, 'image', options),
    exportSource: (pageId, options) => exportSlot(pageId, 'source', options),
    dispose: () => {
      if (isDisposed) {
        return;
      }
      startCount++;
      endLive('aborted');
      isDisposed = true;
      camera?.stop();
      link.close();
      store.release([...records.keys()]);
      records.clear();
      straightShapes.clear();
      turns.clear();
      listeners.clear();
    },
  };
};
