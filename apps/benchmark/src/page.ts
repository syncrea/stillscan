/** The part of the benchmark that runs in the browser: simulated pictures in, results of the public SDK out. */
import {
  distance,
  mapQuad,
  quadBounds,
  quadIoU,
  quadToPoints,
  type Point,
  type Quad,
  type Size,
} from '@stillscan/core';
import {
  createDocument,
  documentWords,
  drawDocument,
  type DocumentKind,
} from '@stillscan/testing';
import {
  createScanner,
  type CaptureSettings,
  type PageInfo,
  type Result,
  type Scanner,
  type ScannerDiagnostic,
  type ScannerSnapshot,
} from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';
import { docaligner } from '@syncrea/stillscan-model-docaligner';
import {
  captureScene,
  detectionScene,
  type Light,
  type SceneOptions,
} from './scenes';

/** Enough to be quick, few enough to leave the computer usable. */
const RENDERERS = 6;

/** `run.mts` puts the choice into the address. */
const model =
  new URLSearchParams(location.search).get('model') === 'docaligner'
    ? docaligner()
    : pageDetector();

interface Picture {
  readonly image: ImageData;
  readonly quad?: Quad;
}

interface RenderJob {
  readonly scene: SceneOptions;
  readonly index: number;
  readonly done: (picture: Picture) => void;
}

const jobs: RenderJob[] = [];
const idle: Worker[] = Array.from(
  { length: RENDERERS },
  () =>
    new Worker(new URL('./render.worker.ts', import.meta.url), {
      type: 'module',
    }),
);

const work = (): void => {
  while (jobs.length > 0 && idle.length > 0) {
    const [job] = jobs.splice(0, 1);
    const [worker] = idle.splice(0, 1);
    worker.onmessage = ({ data }: MessageEvent<Picture>) => {
      idle.push(worker);
      job.done(data);
      work();
    };
    worker.postMessage({ scene: job.scene, index: job.index });
  }
};

const render = (scene: SceneOptions, index: number): Promise<Picture> =>
  new Promise((done) => {
    jobs.push({ scene, index, done });
    work();
  });

const valueOf = <T>(result: Result<T>): T => {
  if (!result.success) {
    throw new Error(`${result.error.code}: ${result.error.detail}`);
  }
  return result.value;
};

const toFile = async (
  image: ImageData,
  { x, y, width, height } = {
    x: 0,
    y: 0,
    width: image.width,
    height: image.height,
  },
): Promise<Blob> => {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')?.putImageData(image, -x, -y);
  return canvas.convertToBlob({ type: 'image/png' });
};

const toBase64 = async (file: Blob): Promise<string> => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
};

const wait = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const until = async (
  scanner: Scanner,
  isTrue: (snapshot: ScannerSnapshot) => boolean,
): Promise<boolean> => {
  const start = performance.now();
  while (!isTrue(scanner.snapshot)) {
    if (performance.now() - start > 20_000) {
      return false;
    }
    await wait(20);
  }
  return true;
};

/** Where the page was found and where it is. */
export interface DetectionOutcome {
  readonly found: boolean;
  readonly iou: number;
  /** Mean distance of the corners, as a share of the page's diagonal. */
  readonly cornerError: number;
  /** How far the found upper edge lies inside the page, as a share of the page's sides. */
  readonly topCut: number;
}

/** How far `found` lies from `from` on the way to `to`, as a share of that way. */
const shareOfWay = (found: Point, from: Point, to: Point): number => {
  const [x, y] = [to.x - from.x, to.y - from.y];
  return ((found.x - from.x) * x + (found.y - from.y) * y) / (x * x + y * y);
};

const compare = (page: PageInfo, truth: Quad): DetectionOutcome => {
  const corners = quadToPoints(truth);
  const errors = quadToPoints(page.quad).map((p, i) => distance(p, corners[i]));
  return {
    found: page.isDetected,
    iou: page.isDetected ? quadIoU(page.quad, truth) : 0,
    cornerError:
      errors.reduce((sum, v) => sum + v, 0) /
      4 /
      distance(truth.topLeft, truth.bottomRight),
    topCut:
      (shareOfWay(page.quad.topLeft, truth.topLeft, truth.bottomLeft) +
        shareOfWay(page.quad.topRight, truth.topRight, truth.bottomRight)) /
      2,
  };
};

let importer: Scanner | undefined;

const importPage = async (file: Blob): Promise<PageInfo> => {
  importer ??= createScanner({
    model,
    enhancement: { preset: 'original' },
  });
  const page = valueOf(await importer.importImage(file));
  importer.clearPages();
  return page;
};

const detect = async (
  seed: number,
  hasPage: boolean,
): Promise<{
  readonly whole: DetectionOutcome;
  /** In a picture that is cut to the page and 5 % of room, as after a capture. */
  readonly tight?: DetectionOutcome;
  /** Whether a coloured bar runs along the page's upper edge. */
  readonly hasBar: boolean;
}> => {
  const scene = detectionScene(seed, hasPage);
  const hasBar = scene.document === 'letter' || scene.document === 'invoice';
  const { image, quad } = await render(scene, 0);
  const page = await importPage(await toFile(image));
  if (!quad) {
    return {
      hasBar,
      whole: { found: page.isDetected, iou: 0, cornerError: 0, topCut: 0 },
    };
  }
  const { x, y, width, height } = quadBounds(quad);
  const margin = Math.max(width, height) * 0.05;
  const left = Math.max(0, Math.round(x - margin));
  const top = Math.max(0, Math.round(y - margin));
  const cut = {
    x: left,
    y: top,
    width: Math.min(image.width, Math.round(x + width + margin)) - left,
    height: Math.min(image.height, Math.round(y + height + margin)) - top,
  };
  const tight = await importPage(await toFile(image, cut));
  return {
    hasBar,
    whole: compare(page, quad),
    tight: compare(
      tight,
      mapQuad(quad, (p) => ({ x: p.x - left, y: p.y - top })),
    ),
  };
};

export interface CaptureRequest {
  readonly document: DocumentKind;
  readonly light: Light;
  readonly size: Size;
  readonly seed: number;
  readonly frameCount: number;
  /** Milliseconds between two frames. */
  readonly interval: number;
  /**
   * Milliseconds from the first outline to the shutter, `after-all` for a
   * shutter once every frame was shown, or `by-itself` for the automatic one.
   */
  readonly shutter: number | 'after-all' | 'by-itself';
  /** One capture is made with each of these, all of the same frames. */
  readonly settings: readonly Partial<CaptureSettings>[];
}

export interface CaptureOutcome {
  readonly page: PageInfo;
  /** JPEG, as an app gets it by default. */
  readonly file: string;
  readonly measured: Pick<
    Extract<ScannerDiagnostic, { readonly type: 'capture' }>,
    'light' | 'taken' | 'total'
  >;
}

/**
 * Captures with a camera that shows every frame exactly once. Showing them
 * again would let the stack average copies of the same noise.
 */
const captureOnce = async (
  empty: ImageData,
  frames: readonly ImageData[],
  { interval, shutter }: Pick<CaptureRequest, 'interval' | 'shutter'>,
  settings: Partial<CaptureSettings>,
): Promise<CaptureOutcome> => {
  const [{ width, height }] = frames;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const show = (image: ImageData): void => context?.putImageData(image, 0, 0);
  show(empty);
  navigator.mediaDevices.getUserMedia = async () => canvas.captureStream();
  let isLoaded = false;
  let measured: CaptureOutcome['measured'] | undefined;
  const scanner = createScanner({
    model,
    // The results must not depend on how fast this computer is.
    memory: 'high',
    isAutoCaptureEnabled: shutter === 'by-itself',
    capture: settings,
    onDiagnostic: (diagnostic) => {
      isLoaded ||= diagnostic.type === 'model-loaded';
      if (diagnostic.type === 'capture') {
        measured = diagnostic;
      }
    },
  });
  try {
    const starting = scanner.start(
      document.getElementById('video') as HTMLVideoElement,
    );
    const nudge = setInterval(() => show(empty), 100);
    valueOf(await starting);
    await until(scanner, () => isLoaded);
    clearInterval(nudge);
    // The first frame only tells where the page is.
    show(frames[0]);
    await until(scanner, ({ outline }) => outline !== undefined);
    const start = performance.now();
    const showRest = async (): Promise<void> => {
      for (const frame of frames.slice(1)) {
        await wait(interval);
        show(frame);
      }
      await wait(interval);
    };
    const showing = showRest();
    if (shutter === 'by-itself') {
      await showing;
      // Over and over, until there was a moment to take the picture in.
      for (let i = 0; !measured && i < 5 * frames.length; i++) {
        show(frames[i % frames.length]);
        await wait(interval);
      }
      await until(scanner, () => measured !== undefined);
    } else if (shutter === 'after-all') {
      await showing;
    } else {
      await wait(shutter - (performance.now() - start));
    }
    const captured = shutter === 'by-itself' ? undefined : scanner.capture();
    await showing;
    const page = captured ? valueOf(await captured) : scanner.snapshot.pages[0];
    if (!measured) {
      throw new Error('no diagnostic');
    }
    return {
      page,
      measured,
      file: await toBase64(valueOf(await scanner.exportPage(page.id))),
    };
  } finally {
    scanner.dispose();
  }
};

const capture = async ({
  document: kind,
  light,
  size,
  seed,
  frameCount,
  settings,
  ...timing
}: CaptureRequest): Promise<readonly CaptureOutcome[]> => {
  const scene = captureScene(kind, light, size, seed, frameCount);
  const { document: _, ...desk } = scene;
  void _;
  const [empty, ...pictures] = await Promise.all([
    render({ ...desk, frameCount: 1 }, 0),
    ...Array.from({ length: frameCount }, (_, i) => render(scene, i)),
  ]);
  const frames = pictures.map(({ image }) => image);
  const outcomes: CaptureOutcome[] = [];
  for (const one of settings) {
    outcomes.push(await captureOnce(empty.image, frames, timing, one));
  }
  return outcomes;
};

/** The document without any camera: what a text recognition can reach at best. */
const clean = async (kind: DocumentKind, seed: number): Promise<string> => {
  const { data, width, height } = drawDocument(createDocument(kind, seed), 10);
  return toBase64(
    await toFile(
      new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height),
    ),
  );
};

const words = (kind: DocumentKind, seed: number): readonly string[] =>
  documentWords(createDocument(kind, seed));

const benchmark = { detect, capture, clean, words };

export type Benchmark = typeof benchmark;

declare global {
  interface Window {
    benchmark: Benchmark;
  }
}
window.benchmark = benchmark;
