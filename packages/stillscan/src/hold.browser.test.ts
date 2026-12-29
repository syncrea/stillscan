import {
  mapQuad,
  succeed,
  type ModelDefinition,
  type Stages,
} from '@stillscan/core';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { loadModel } from './model.testing';
import type { ScannerDiagnostic, ScannerOptions } from './options';
import { createScene, type Scene } from './simulated-camera.testing';

type CaptureDiagnostic = Extract<
  ScannerDiagnostic,
  { readonly type: 'capture' }
>;

const wait = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Timers and messages are late now and then on a busy computer. */
const SLACK = 250;

describe.runIf(canScan)('how long a person holds still', () => {
  let model: ModelDefinition;
  let form: Scene;
  let bench: Bench;
  let scores: number;
  /** Milliseconds the next detections take. */
  let detectTime: number;

  beforeAll(async () => {
    model = await loadModel();
    form = createScene({ document: 'form', size: { width: 720, height: 960 } });
  });
  afterEach(() => bench.dispose());

  const scoreWith =
    (noise: number, time = 0): Stages['score'] =>
    async () => {
      scores++;
      await wait(time);
      return succeed({ sharpness: 1, brightness: 0.7, noise });
    };

  const detect: Stages['detect'] = async ({ frame }) => {
    const { x, y } = frame.origin?.offset ?? { x: 0, y: 0 };
    const [quad] = form.quads;
    await wait(detectTime);
    return succeed(
      quad
        ? {
            found: true,
            confidence: 1,
            quad: mapQuad(quad, (p) => ({ x: p.x - x, y: p.y - y })),
          }
        : { found: false },
    );
  };

  const start = async (
    stages: Partial<Stages>,
    options: Partial<ScannerOptions> = {},
  ): Promise<void> => {
    scores = 0;
    detectTime = 50;
    bench = setUpScanner(model, form, {
      camera: { minShortSide: 720 },
      isAutoCaptureEnabled: false,
      ...options,
      stages: { detect, ...stages },
    });
    valueOf(await bench.scanner.start(bench.video));
  };

  const lastCapture = (): CaptureDiagnostic => {
    const found = bench.diagnostics
      .filter(({ type }) => type === 'capture')
      .at(-1);
    if (found?.type !== 'capture') {
      throw new Error('no capture');
    }
    return found;
  };

  it('is not longer because a detection is running', async () => {
    await start({ score: scoreWith(0.004) });
    const { scanner, until } = bench;
    await until(({ pictureProgress }) => pictureProgress > 0.3);
    detectTime = 3000;
    await wait(300);
    const capture = scanner.capture();
    await until(({ status }) => status === 'processing');
    detectTime = 0;
    valueOf(await capture);
    expect(lastCapture().taken).toBeLessThan(SLACK);
    expect(lastCapture().origin).toMatchObject({
      strategy: 'sharpest',
      reason: 'low-noise',
      noise: 0.004,
    });
  }, 30_000);

  it('ends at the limit when the worker is busy, and says when it takes longer', async () => {
    await start(
      { score: scoreWith(0.2, 900) },
      { capture: { timeLimit: 200, noisyTimeLimit: 700 } },
    );
    const { scanner, until } = bench;
    await until(({ outline }) => outline !== undefined);
    // The noise is known once the first frame is done and the second begins.
    await vi.waitFor(() => expect(scores).toBeGreaterThanOrEqual(2), 10_000);
    const hints: (string | undefined)[] = [];
    scanner.subscribe(({ status, hint }) => {
      if (status === 'capturing') {
        hints.push(hint);
      }
    });
    valueOf(await scanner.capture());
    expect(hints).toContain('hold-longer');
    const { taken } = lastCapture();
    expect(taken).toBeLessThan(700 + SLACK);
    expect(lastCapture().total).toBeGreaterThan(taken);
  }, 30_000);

  it('waits for the first frame when there is none', async () => {
    await start({}, { capture: { timeLimit: 0, noisyTimeLimit: 0 } });
    // Nothing was detected yet, let alone collected.
    expect(valueOf(await bench.scanner.capture()).source).toMatchObject({
      type: 'camera',
    });
  }, 30_000);

  it('stops scoring every frame once the picture is good enough', async () => {
    await start({ score: scoreWith(0.004) });
    await bench.until(({ pictureProgress }) => pictureProgress === 1);
    expect(scores).toBeLessThan(12);
    const before = scores;
    await wait(2200);
    // Four a second keep the picture up to date. The camera shows 30.
    expect(scores - before).toBeGreaterThanOrEqual(1);
    expect(scores - before).toBeLessThanOrEqual(10);
  }, 30_000);

  it('waits for a frame in which the page does not move', async () => {
    let blur = 0.01;
    await start(
      {
        score: async () => {
          scores++;
          return succeed({ sharpness: 1, brightness: 0.7, noise: 0.004, blur });
        },
      },
      {
        isAutoCaptureEnabled: true,
        // Only a page at rest ends the wait.
        session: { autoCapture: { movementLimit: 600_000 } },
      },
    );
    const { scanner, until } = bench;
    await until(({ autoCapture }) => autoCapture.progress === 0.9);
    // Eight are enough in other cases.
    await vi.waitFor(() => expect(scores).toBeGreaterThan(8), 20_000);
    expect(scanner.snapshot).toMatchObject({
      status: 'running',
      hint: 'hold-still',
    });
    blur = 0;
    await until(({ pages }) => pages.length === 1);
    expect(lastCapture().origin).not.toHaveProperty('isLikelyBlurred');
  }, 60_000);

  it('does not fire before the first frame was looked at, as on a slow phone', async () => {
    let isScored = false;
    let wasEarly = false;
    await start(
      {
        score: async () => {
          await wait(700);
          isScored = true;
          return succeed({
            sharpness: 1,
            brightness: 0.7,
            noise: 0.004,
            blur: 0,
          });
        },
      },
      {
        isAutoCaptureEnabled: true,
        session: { autoCapture: { movementLimit: 600_000 } },
      },
    );
    bench.scanner.subscribe(({ status }) => {
      wasEarly ||= status === 'capturing' && !isScored;
    });
    await bench.until(({ pages }) => pages.length === 1);
    expect(wasEarly).toBe(false);
  }, 60_000);

  it('takes a page that never rests all the same, and says so', async () => {
    await start(
      {
        score: async () =>
          succeed({
            sharpness: 1,
            brightness: 0.7,
            noise: 0.004,
            blur: 0.01,
          }),
      },
      {
        isAutoCaptureEnabled: true,
        capture: { timeLimit: 200 },
        session: { autoCapture: { movementLimit: 200 } },
      },
    );
    await bench.until(({ pages }) => pages.length === 1);
    expect(bench.scanner.snapshot.pages[0].source).toMatchObject({
      type: 'camera',
      capture: { stopReason: 'time-up', isLikelyBlurred: true },
    });
  }, 60_000);

  it('is measured, with the light and with who did what', async () => {
    await start({ score: scoreWith(0.004) }, { isAutoCaptureEnabled: true });
    await bench.until(({ pages }) => pages.length === 1);
    const { held, taken, light, timeline } = lastCapture();
    // The steady time and the detection that ends it.
    expect(held).toBeGreaterThanOrEqual(300);
    expect(held).toBeLessThan(300 + 2 * SLACK);
    expect(taken).toBeLessThan(500 + SLACK);
    expect(light).toMatchObject({ noise: 0.004, brightness: 0.7 });
    const starts = timeline.map((step) => step.start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    const workers = new Map(timeline.map(({ step, worker }) => [step, worker]));
    expect(workers.get('detect')).toBe('finder');
    expect(workers.get('score')).toBe('maker');
  }, 30_000);
});
