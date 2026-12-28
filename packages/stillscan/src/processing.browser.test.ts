import {
  createFrame,
  mapQuad,
  succeed,
  type ModelDefinition,
  type Stages,
} from '@stillscan/core';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { loadModel } from './model.testing';
import type { ScannerOptions } from './options';
import type { ScannerSnapshot } from './scanner';
import { createScene, type Scene } from './simulated-camera.testing';

const SMALL = { width: 720, height: 960 };

const wait = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

describe.runIf(canScan)('between the picture and its page', () => {
  let model: ModelDefinition;
  let form: Scene;
  let receipt: Scene;
  let bench: Bench;
  /** Live frames that the worker was asked to look at. */
  let looks: number;
  let scores: number;
  let finishPage: () => void;
  /** A page is straight, and its look waits for `finishPage`. */
  let isWaiting: boolean;

  beforeAll(async () => {
    model = await loadModel();
    form = createScene({ document: 'form', size: SMALL });
    receipt = createScene({ document: 'receipt', seed: 2, size: SMALL });
  });
  afterEach(() => bench.dispose());

  /** A scanner whose page is only ready when the test says so. */
  const setUp = async (
    options: Partial<ScannerOptions> = {},
    stages: Partial<Stages> = {},
  ): Promise<void> => {
    looks = 0;
    scores = 0;
    isWaiting = false;
    let isFinished = Promise.resolve();
    const hold = (): void => {
      isFinished = new Promise((resolve) => {
        finishPage = resolve;
      });
    };
    hold();
    bench = setUpScanner(model, form, {
      camera: { minShortSide: 720 },
      isAutoCaptureEnabled: false,
      ...options,
      stages: {
        score: async () => {
          scores++;
          return succeed({ sharpness: 1, brightness: 0.7 });
        },
        enhance: async ({ frame }) => {
          isWaiting = true;
          await isFinished;
          hold();
          const { width, height } = frame;
          const data = new Uint8ClampedArray(width * height * 4).fill(200);
          return succeed(
            createFrame({
              type: 'pixels',
              pixels: { format: 'rgba8', width, height, data },
            }),
          );
        },
        ...stages,
      },
    });
    valueOf(await bench.scanner.start(bench.video));
  };

  const isProcessing = ({ status }: ScannerSnapshot): boolean =>
    status === 'processing';

  const countDetections = (): number =>
    bench.diagnostics.filter(({ type }) => type === 'detection').length;

  it('needs no more frames, looks at nothing, and says so', async () => {
    await setUp(
      {},
      {
        detect: async ({ frame }) => {
          looks++;
          const { x, y } = frame.origin?.offset ?? { x: 0, y: 0 };
          const [quad] = form.quads;
          return succeed(
            quad
              ? {
                  found: true,
                  confidence: 1,
                  quad: mapQuad(quad, (p) => ({ x: p.x - x, y: p.y - y })),
                }
              : { found: false },
          );
        },
      },
    );
    const { scanner, until, diagnostics } = bench;
    const statuses: string[] = [];
    scanner.subscribe(({ status }) => {
      if (statuses.at(-1) !== status) {
        statuses.push(status);
      }
    });
    await until(({ outline }) => outline !== undefined);
    const captured = scanner.capture();
    await until(isProcessing);
    expect(scanner.snapshot.outline).toBeUndefined();
    expect(scanner.snapshot.hint).toBeUndefined();
    // The page is looked for once more, in the picture itself.
    await vi.waitFor(() => expect(isWaiting).toBe(true), 10_000);
    const before = { looks, scores, detections: countDetections() };
    await wait(1200);
    expect({ looks, scores, detections: countDetections() }).toEqual(before);
    expect(scanner.snapshot.outline).toBeUndefined();

    // It is this capture that somebody wants now.
    const again = scanner.capture();
    finishPage();
    expect(valueOf(await again).id).toBe(valueOf(await captured).id);
    expect(statuses).toEqual(['running', 'capturing', 'processing', 'running']);
    const capture = diagnostics.find(({ type }) => type === 'capture');
    if (capture?.type !== 'capture') {
      throw new Error('no diagnostic');
    }
    expect(capture.taken).toBeGreaterThan(0);
    // The wait above, without the rounding of timers.
    expect(capture.total - capture.taken).toBeGreaterThan(1190);
    await until(({ outline }) => outline !== undefined);
  }, 60_000);

  it('does not take the same page twice, but one that was swapped meanwhile', async () => {
    await setUp({ isAutoCaptureEnabled: true });
    const { scanner, camera, until } = bench;
    await until(isProcessing);
    // Longer than a page may be out of sight.
    await wait(2500);
    finishPage();
    await until(({ outline }) => outline !== undefined);
    await wait(2500);
    expect(scanner.snapshot).toMatchObject({
      status: 'running',
      autoCapture: { isWaitingForChange: true },
    });
    expect(scanner.snapshot.pages).toHaveLength(1);

    camera.show(receipt);
    await until(isProcessing);
    camera.show(form);
    await wait(500);
    finishPage();
    await until(({ pages }) => pages.length === 2);
    await until(isProcessing);
    finishPage();
    await until(({ pages }) => pages.length === 3);
  }, 90_000);

  it('can be paused, and keeps a retake that is asked for meanwhile', async () => {
    await setUp();
    const { scanner, until } = bench;
    await until(({ outline }) => outline !== undefined);
    const first = scanner.capture();
    await until(isProcessing);
    finishPage();
    const { id } = valueOf(await first);

    const second = scanner.capture();
    await until(isProcessing);
    scanner.pause();
    scanner.setRetake(id);
    expect(scanner.snapshot).toMatchObject({
      status: 'processing',
      isPaused: true,
    });
    finishPage();
    const added = valueOf(await second);
    expect(scanner.snapshot).toMatchObject({
      status: 'running',
      isPaused: true,
      retakePageId: id,
      pages: [{ id }, { id: added.id }],
    });
    scanner.resume();
    await until(({ outline }) => outline !== undefined);
  }, 60_000);

  it('is given up when the camera stops, ends or the scanner goes', async () => {
    await setUp();
    const { scanner, camera, video, until } = bench;
    const take = async (): ReturnType<typeof scanner.capture> => {
      const captured = scanner.capture();
      await until(isProcessing);
      return captured;
    };
    const interrupt = async (how: () => void): Promise<unknown> => {
      const captured = take();
      await until(isProcessing);
      how();
      finishPage();
      return captured;
    };
    expect(await interrupt(scanner.stop)).toMatchObject({
      error: { code: 'aborted' },
    });
    expect(scanner.snapshot).toMatchObject({ status: 'idle', pages: [] });

    valueOf(await scanner.start(video));
    expect(await interrupt(camera.end)).toMatchObject({
      error: { code: 'camera-ended' },
    });
    expect(scanner.snapshot).toMatchObject({
      status: 'idle',
      lastError: 'camera-ended',
    });

    // The new camera looks for pages again.
    valueOf(await scanner.start(video));
    await until(({ outline }) => outline !== undefined);
    expect(await interrupt(scanner.dispose)).toMatchObject({
      error: { code: 'aborted' },
    });
  }, 60_000);
});
