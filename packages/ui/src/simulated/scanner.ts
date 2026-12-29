import type {
  EnhancementPreset,
  ErrorCode,
  ExportOptions,
  HintCode,
  PageFinding,
  PageInfo,
  Point,
  PageOutline,
  PageRotation,
  Quad,
  Result,
  Scanner,
  ScannerCamera,
  ScannerError,
  ScannerSnapshot,
  Size,
} from '@syncrea/stillscan';
import {
  contextOf,
  createCanvas,
  drawDesk,
  drawSheet,
  rotate,
  SHEET_COUNT,
  SHEET_SIZE,
  straighten,
} from './documents';

/** What the simulated camera sees. */
export interface SimulatedView {
  /** Corners as shares of the picture, 0 to 1. Without them no page is in view. */
  readonly quad?: Quad;
  readonly hint?: HintCode;
  /** 0 to 1. */
  readonly autoCaptureProgress?: number;
  /** 0 to 1. */
  readonly pictureProgress?: number;
  readonly isWaitingForChange?: boolean;
  /** A picture that is taken now is marked as likely blurred. */
  readonly isBlurred?: boolean;
}

export type SimulatedCall =
  | 'preload'
  | 'start'
  | 'capture'
  | 'importImage'
  | 'setCorners'
  | 'setEnhancement'
  | 'setRotation'
  | 'exportPage'
  | 'exportSource';

export interface SimulatedScannerOptions {
  /** Plays a person who points the phone at one page after the other. On by default. */
  readonly isPlaying?: boolean;
  /** How long opening the camera, taking a picture and an import take, in milliseconds. */
  readonly delay?: number;
  /** How long it takes to make a page of a picture that was taken, in milliseconds. Twice the `delay` when left out. */
  readonly processingDelay?: number;
  readonly hasTorch?: boolean;
  /** How long loading the model seems to take, in milliseconds. It is there from the beginning when left out. */
  readonly loadingTime?: number;
  readonly cameras?: readonly ScannerCamera[];
}

/** A scanner without a camera, for demos and tests. All documents are fictional. */
export interface SimulatedScanner extends Scanner {
  /** Shows exactly this and ends the play. */
  show(view: SimulatedView): void;
  /** Tells this about finding pages, for example that the model is loading. */
  showPageFinding(pageFinding: PageFinding): void;
  /** The next call of this kind fails with this error. */
  failNext(call: SimulatedCall, error: ErrorCode | ScannerError): void;
  /** Ends the camera from outside, as a phone call does. */
  endCamera(): void;
}

interface StoredPage {
  readonly source: HTMLCanvasElement;
  /** What the page is like with the rotation 0. */
  readonly straight: Pick<PageInfo, 'size' | 'proportions'>;
}

const ROTATIONS: readonly PageRotation[] = [0, 90, 180, 270];

const DETECTION_INTERVAL = 160;
const FRAME_INTERVAL = 66;

const DEFAULT_CAMERAS: readonly ScannerCamera[] = [
  { deviceId: 'back', label: 'Back camera' },
  { deviceId: 'wide', label: 'Back wide camera' },
];

const quadOf = (...n: readonly number[]): Quad => ({
  topLeft: { x: n[0], y: n[1] },
  topRight: { x: n[2], y: n[3] },
  bottomRight: { x: n[4], y: n[5] },
  bottomLeft: { x: n[6], y: n[7] },
});

/** Views as in the mockup: a page far away, and one that fills the picture. */
const FAR = quadOf(0.4, 0.34, 0.71, 0.32, 0.77, 0.55, 0.37, 0.565);
const NEAR = quadOf(0.15, 0.19, 0.83, 0.17, 0.9, 0.72, 0.09, 0.74);
/** The same for a picture that is wider than high. */
const FAR_WIDE = quadOf(0.42, 0.3, 0.57, 0.29, 0.59, 0.66, 0.41, 0.67);
const NEAR_WIDE = quadOf(0.33, 0.1, 0.67, 0.09, 0.7, 0.9, 0.3, 0.91);

const mapQuad = (quad: Quad, map: (point: Point) => Point): Quad => ({
  topLeft: map(quad.topLeft),
  topRight: map(quad.topRight),
  bottomRight: map(quad.bottomRight),
  bottomLeft: map(quad.bottomLeft),
});

const blend = (a: Quad, b: Quad, share: number): Quad => {
  const mix = (from: Point, to: Point): Point => ({
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
  });
  return {
    topLeft: mix(a.topLeft, b.topLeft),
    topRight: mix(a.topRight, b.topRight),
    bottomRight: mix(a.bottomRight, b.bottomRight),
    bottomLeft: mix(a.bottomLeft, b.bottomLeft),
  };
};

const ramp = (time: number, from: number, to: number): number =>
  Math.min(1, Math.max(0, (time - from) / (to - from)));

/** The play for one page: nothing there, too far, closer, then held. */
const viewAt = (time: number, isWide: boolean): SimulatedView => {
  if (time < 1300) {
    return { hint: 'no-page' };
  }
  const [far, near] = isWide ? [FAR_WIDE, NEAR_WIDE] : [FAR, NEAR];
  const closer = ramp(time, 3300, 4500);
  const eased = closer * closer * (3 - 2 * closer);
  // A hand is never quite still, and moves less when it concentrates.
  const tremor = 0.012 - 0.008 * ramp(time, 4500, 5200);
  const sway = {
    x: tremor * Math.sin(time / 310),
    y: tremor * 0.7 * Math.cos(time / 230),
  };
  return {
    quad: mapQuad(blend(far, near, eased), ({ x, y }) => ({
      x: x + sway.x,
      y: y + sway.y,
    })),
    hint: closer < 0.7 ? 'too-far' : time < 7200 ? 'hold-still' : 'ready',
    autoCaptureProgress: ramp(time, 5000, 7200),
    pictureProgress: ramp(time, 4700, 7400),
  };
};

const wait = (time: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, time));

const succeed = <T>(value: T): Result<T> => ({ success: true, value });

/** The fields of a snapshot that tell of a failure, or that there is none. */
const failed = (
  lastFailure?: ScannerError,
): Pick<ScannerSnapshot, 'lastError' | 'lastFailure'> => ({
  lastError: lastFailure?.code,
  lastFailure,
});

const fail = (code: ErrorCode): Result<never> => ({
  success: false,
  error: { code } as ScannerError,
});

/**
 * Creates a scanner that behaves like the SDK's but needs no camera, no model
 * and no worker. It really straightens its pages, so moved corners and looks
 * show an effect.
 */
export const createSimulatedScanner = ({
  isPlaying: shouldPlay = true,
  delay = 500,
  processingDelay = 2 * delay,
  hasTorch = true,
  cameras = DEFAULT_CAMERAS,
  loadingTime,
}: SimulatedScannerOptions = {}): SimulatedScanner => {
  const listeners = new Set<(snapshot: ScannerSnapshot) => void>();
  const stored = new Map<string, StoredPage>();
  const failures = new Map<SimulatedCall, ScannerError>();
  let snapshot: ScannerSnapshot = {
    status: 'idle',
    autoCapture: { isEnabled: true, progress: 0, isWaitingForChange: false },
    pages: [],
    pictureProgress: 0,
    pageFinding: { status: loadingTime === undefined ? 'ready' : 'not-loaded' },
    isPaused: false,
    isImporting: false,
  };
  let isPlaying = shouldPlay;
  let view: SimulatedView = {};
  let picture = createCanvas({ width: 1080, height: 1920 });
  let sheetIndex = 0;
  let sheetImage: HTMLCanvasElement | undefined;
  let pageCount = 0;
  let playStart = 0;
  let camera = 0;
  let capturing: Promise<Result<PageInfo>> | undefined;
  let loading: Promise<Result<undefined>> | undefined;
  let timers: readonly ReturnType<typeof setInterval>[] = [];

  const update = (changes: Partial<ScannerSnapshot>): void => {
    snapshot = { ...snapshot, ...changes };
    listeners.forEach((listener) => listener(snapshot));
  };

  const takeFailure = (
    call: SimulatedCall,
  ): Extract<Result<never>, { success: false }> | undefined => {
    const error = failures.get(call);
    failures.delete(call);
    return error && { success: false, error };
  };

  const isFinding = (): boolean => snapshot.pageFinding.status === 'ready';

  const load = async (): Promise<Result<undefined>> => {
    const steps = 20;
    for (let step = 0; step < steps; step++) {
      update({ pageFinding: { status: 'loading', progress: step / steps } });
      await wait((loadingTime ?? 0) / steps);
    }
    const failure = takeFailure('preload');
    update({
      pageFinding: failure
        ? { status: 'failed', error: failure.error }
        : { status: 'ready' },
      ...(failure && snapshot.status !== 'idle' && failed(failure.error)),
    });
    if (snapshot.status !== 'idle') {
      observe();
    }
    return failure ?? succeed(undefined);
  };

  const preload: Scanner['preload'] = async () => {
    if (isFinding()) {
      return succeed(undefined);
    }
    loading ??= load().finally(() => {
      loading = undefined;
    });
    return loading;
  };

  const pictureQuad = (): Quad | undefined =>
    view.quad &&
    mapQuad(view.quad, ({ x, y }) => ({
      x: x * picture.width,
      y: y * picture.height,
    }));

  const drawView = (): void => {
    const quad = pictureQuad();
    sheetImage ??= drawSheet(sheetIndex);
    drawDesk(picture, quad && { image: sheetImage, quad });
  };

  const outlineInView = (): PageOutline | undefined => {
    const quad = isFinding() ? pictureQuad() : undefined;
    return (
      quad && {
        quad,
        pictureSize: { width: picture.width, height: picture.height },
      }
    );
  };

  /** Passes on what the camera sees, as a detection does. */
  const observe = (): void => {
    if (snapshot.isPaused || snapshot.status === 'processing') {
      return;
    }
    const { isEnabled } = snapshot.autoCapture;
    const isRunning = snapshot.status === 'running';
    const isWaitingForChange = view.isWaitingForChange ?? false;
    update({
      hint: isFinding() ? view.hint : undefined,
      outline: outlineInView(),
      pictureProgress: isFinding() ? (view.pictureProgress ?? 0) : 0,
      autoCapture: {
        isEnabled,
        isWaitingForChange,
        progress:
          isFinding() && isRunning && isEnabled && !isWaitingForChange
            ? (view.autoCaptureProgress ?? 0)
            : 0,
      },
    });
    if (isPlaying && isRunning && snapshot.autoCapture.progress === 1) {
      void capture();
    }
  };

  const stopTimers = (): void => {
    timers.forEach((timer) => clearInterval(timer));
    timers = [];
  };

  const play = (): void => {
    stopTimers();
    if (!isPlaying) {
      drawView();
      observe();
      return;
    }
    playStart = performance.now();
    const isWide = picture.width > picture.height;
    const look = (): void => {
      view = viewAt(performance.now() - playStart, isWide);
    };
    look();
    drawView();
    observe();
    timers = [
      setInterval(() => {
        look();
        drawView();
        if (snapshot.status !== 'processing') {
          update({ outline: outlineInView() });
        }
      }, FRAME_INTERVAL),
      setInterval(observe, DETECTION_INTERVAL),
    ];
  };

  const describe = (
    source: HTMLCanvasElement,
    quad: Quad,
    preset: EnhancementPreset,
    rest: Pick<PageInfo, 'source' | 'isDetected'>,
  ): PageInfo => {
    pageCount += 1;
    const id = `page-${pageCount}`;
    const size = rest.isDetected
      ? SHEET_SIZE
      : { width: source.width, height: source.height };
    const straight: StoredPage['straight'] = {
      size,
      proportions: {
        aspectRatio: size.width / size.height,
        format: rest.isDetected ? 'a-series' : 'custom',
      },
    };
    stored.set(id, { source, straight });
    return {
      ...rest,
      ...straight,
      id,
      quad,
      sourceSize: { width: source.width, height: source.height },
      rotation: 0,
      enhancement: { preset },
    };
  };

  const addPage = (page: PageInfo, replacePageId?: string): PageInfo => {
    const { pages } = snapshot;
    const isReplaced = pages.some(({ id }) => id === replacePageId);
    if (replacePageId && isReplaced) {
      stored.delete(replacePageId);
    }
    update({
      pages: isReplaced
        ? pages.map((other) => (other.id === replacePageId ? page : other))
        : [...pages, page],
    });
    return page;
  };

  const wholePicture = ({ width, height }: Size): Quad => ({
    topLeft: { x: 0, y: 0 },
    topRight: { x: width, y: 0 },
    bottomRight: { x: width, y: height },
    bottomLeft: { x: 0, y: height },
  });

  const takePicture = async (
    replacePageId: string | undefined,
  ): Promise<Result<PageInfo>> => {
    const run = camera;
    update({ status: 'capturing', ...failed() });
    await wait(delay);
    if (run !== camera) {
      return fail('aborted');
    }
    drawView();
    const source = createCanvas(picture);
    contextOf(source).drawImage(picture, 0, 0);
    const quad = pictureQuad();
    const { isBlurred } = view;
    update({ status: 'processing', hint: undefined, outline: undefined });
    await Promise.all([wait(processingDelay), loading]);
    if (run !== camera) {
      return fail('aborted');
    }
    const failure = takeFailure('capture');
    if (failure) {
      update({ status: 'running', ...failed(failure.error) });
      observe();
      return failure;
    }
    const isFound = quad !== undefined && isFinding();
    const page = addPage(
      describe(source, isFound ? quad : wholePicture(source), 'colour', {
        source: {
          type: 'camera',
          capture: {
            strategy: 'stacked',
            frameCount: 10,
            stopReason: 'target-reached',
            noise: 0.003,
            ...(isBlurred && { isLikelyBlurred: true }),
          },
        },
        isDetected: isFound,
      }),
      replacePageId,
    );
    update({ status: 'running', retakePageId: undefined });
    if (isPlaying) {
      sheetIndex = (sheetIndex + 1) % SHEET_COUNT;
      sheetImage = undefined;
      if (!snapshot.isPaused) {
        play();
      }
    } else {
      observe();
    }
    return succeed(page);
  };

  const capture: Scanner['capture'] = async ({
    replacePageId = snapshot.retakePageId,
  } = {}) => {
    const { status } = snapshot;
    if ((status === 'capturing' || status === 'processing') && capturing) {
      return capturing;
    }
    if (status !== 'running' || snapshot.isPaused) {
      return fail('not-running');
    }
    capturing = takePicture(replacePageId);
    return capturing;
  };

  const change = (
    call: SimulatedCall,
    pageId: string,
    changes: Partial<PageInfo>,
  ): Result<PageInfo> => {
    const failure = takeFailure(call);
    const page = snapshot.pages.find(({ id }) => id === pageId);
    if (failure || !page) {
      return failure ?? fail('unknown-page');
    }
    const changed = { ...page, ...changes };
    update({
      pages: snapshot.pages.map((other) =>
        other.id === pageId ? changed : other,
      ),
    });
    return succeed(changed);
  };

  const setRotation: Scanner['setRotation'] = async (pageId, wanted) => {
    const straight = stored.get(pageId)?.straight;
    // The number from the list, because -0 is equal to 0 but not the same.
    const rotation = ROTATIONS.find((known) => known === wanted);
    if (!straight || rotation === undefined) {
      return (
        takeFailure('setRotation') ??
        fail(straight ? 'export-failed' : 'unknown-page')
      );
    }
    const { size, proportions } = straight;
    const isOnItsSide = rotation === 90 || rotation === 270;
    return change('setRotation', pageId, {
      rotation,
      size: isOnItsSide ? { width: size.height, height: size.width } : size,
      proportions: isOnItsSide
        ? { ...proportions, aspectRatio: 1 / proportions.aspectRatio }
        : proportions,
    });
  };

  const toBlob = async (
    canvas: HTMLCanvasElement,
    {
      format = 'jpeg',
      quality = 0.9,
      maxLongSide,
    }: Partial<ExportOptions> = {},
  ): Promise<Result<Blob>> => {
    const scale = Math.min(
      1,
      (maxLongSide ?? Infinity) / Math.max(canvas.width, canvas.height),
    );
    const scaled = createCanvas({
      width: canvas.width * scale,
      height: canvas.height * scale,
    });
    contextOf(scaled).drawImage(canvas, 0, 0, scaled.width, scaled.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      scaled.toBlob(resolve, `image/${format}`, quality),
    );
    return blob ? succeed(blob) : fail('export-failed');
  };

  const removePages = (ids: readonly string[]): void => {
    ids.forEach((id) => stored.delete(id));
    if (ids.some((id) => id === snapshot.retakePageId)) {
      update({ retakePageId: undefined });
    }
    update({ pages: snapshot.pages.filter(({ id }) => !ids.includes(id)) });
  };

  const stop = (error?: ScannerError): void => {
    camera += 1;
    stopTimers();
    if (snapshot.status !== 'idle') {
      update({
        status: 'idle',
        isPaused: false,
        camera: undefined,
        hint: undefined,
        outline: undefined,
        pictureProgress: 0,
        ...(error && failed(error)),
        autoCapture: {
          ...snapshot.autoCapture,
          progress: 0,
          isWaitingForChange: false,
        },
      });
    }
  };

  return {
    get snapshot() {
      return snapshot;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    preload,
    start: async (video, { deviceId = cameras[0]?.deviceId } = {}) => {
      camera += 1;
      const run = camera;
      stopTimers();
      if (snapshot.pageFinding.status === 'not-loaded') {
        void preload();
      }
      update({
        status: 'starting',
        isPaused: false,
        camera: undefined,
        outline: undefined,
        ...failed(),
      });
      await wait(delay);
      if (run !== camera) {
        return fail('aborted');
      }
      const failure = takeFailure('start');
      if (failure) {
        stop(failure.error);
        return failure;
      }
      const isWide = video.clientWidth > video.clientHeight;
      picture = createCanvas(
        isWide ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 },
      );
      const size = { width: picture.width * 2, height: picture.height * 2 };
      update({
        status: 'running',
        camera: { deviceId, size, hasTorch, isTorchOn: false },
      });
      play();
      if (typeof picture.captureStream === 'function') {
        video.srcObject = picture.captureStream();
        // Refused while the page is hidden, and Safari only answers once a
        // picture arrives, so nobody waits for it.
        video.play().catch(() => undefined);
        drawView();
      } else {
        video.poster = picture.toDataURL('image/jpeg');
      }
      return succeed({ size });
    },
    stop: () => stop(),
    listCameras: async () => (camera > 0 ? cameras : []),
    hasTorch,
    setTorch: async (isTorchOn) => {
      const { camera: current } = snapshot;
      if (!current) {
        return fail('not-running');
      }
      update({ camera: { ...current, isTorchOn } });
      return succeed(isTorchOn);
    },
    capture,
    setAutoCapture: (isEnabled) =>
      update({
        autoCapture: { ...snapshot.autoCapture, isEnabled, progress: 0 },
      }),
    setRetake: (retakePageId) => update({ retakePageId }),
    pause: () => {
      if (snapshot.camera && !snapshot.isPaused) {
        stopTimers();
        update({ isPaused: true, outline: undefined, pictureProgress: 0 });
      }
    },
    resume: () => {
      if (snapshot.isPaused) {
        update({ isPaused: false });
        play();
      }
    },
    importImage: async (image, { replacePageId } = {}) => {
      update({ isImporting: true });
      await wait(delay);
      const failure = takeFailure('importImage');
      if (failure) {
        update({ isImporting: false, ...failed(failure.error) });
        return failure;
      }
      try {
        const bitmap = await createImageBitmap(image);
        const source = createCanvas(bitmap);
        contextOf(source).drawImage(bitmap, 0, 0);
        bitmap.close();
        const page = addPage(
          describe(source, wholePicture(source), 'original', {
            source: { type: 'import' },
            isDetected: false,
          }),
          replacePageId,
        );
        update({ isImporting: false });
        return succeed(page);
      } catch {
        const error: ScannerError = { code: 'image-unreadable' };
        update({ isImporting: false, ...failed(error) });
        return { success: false, error };
      }
    },
    setCorners: async (pageId, quad) =>
      change('setCorners', pageId, { quad, isDetected: true }),
    setEnhancement: async (pageId, enhancement) =>
      change('setEnhancement', pageId, { enhancement }),
    setRotation,
    movePage: (pageId, toIndex) => {
      const page = snapshot.pages.find(({ id }) => id === pageId);
      if (page) {
        const others = snapshot.pages.filter((other) => other !== page);
        update({
          pages: [...others.slice(0, toIndex), page, ...others.slice(toIndex)],
        });
      }
    },
    removePage: (pageId) => removePages([pageId]),
    clearPages: () => removePages(snapshot.pages.map(({ id }) => id)),
    exportPage: async (pageId, options) => {
      const failure = takeFailure('exportPage');
      const page = snapshot.pages.find(({ id }) => id === pageId);
      const kept = stored.get(pageId);
      if (failure || !page || !kept) {
        return failure ?? fail('unknown-page');
      }
      const { enhancement, quad, rotation } = page;
      const look = 'preset' in enhancement ? enhancement.preset : 'original';
      const straight = straighten(kept.source, quad, kept.straight.size, look);
      return toBlob(rotate(straight, rotation), options);
    },
    exportSource: async (pageId, options) => {
      const failure = takeFailure('exportSource');
      const source = stored.get(pageId)?.source;
      return failure || !source
        ? (failure ?? fail('unknown-page'))
        : toBlob(source, options);
    },
    dispose: () => {
      stop();
      stored.clear();
      listeners.clear();
    },
    show: (next) => {
      isPlaying = false;
      stopTimers();
      view = next;
      if (snapshot.status !== 'idle') {
        drawView();
        observe();
      }
    },
    showPageFinding: (pageFinding) => {
      update({ pageFinding });
      if (snapshot.status !== 'idle') {
        observe();
      }
    },
    failNext: (call, error) => {
      failures.set(
        call,
        typeof error === 'string' ? ({ code: error } as ScannerError) : error,
      );
    },
    endCamera: () => stop({ code: 'camera-ended' }),
  };
};
