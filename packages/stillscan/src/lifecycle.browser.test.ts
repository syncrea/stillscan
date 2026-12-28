import type { ModelDefinition } from '@stillscan/core';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { loadModel, wasmUrl } from './model.testing';
import type { ScannerSnapshot } from './scanner';
import { countOpenPictures } from './open-pictures.testing';
import { createScene, type Scene } from './simulated-camera.testing';

/** Smaller than a real camera, so that the tests are quick. */
const SMALL = { width: 720, height: 960 };
const camera = { minShortSide: 720 };

const wait = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const count = ({ diagnostics }: Bench, wanted: string): number =>
  diagnostics.filter(({ type }) => type === wanted).length;

describe.runIf(canScan)('the life of a scanner', () => {
  let model: ModelDefinition;
  let form: Scene;
  let bench: Bench;

  beforeAll(async () => {
    model = await loadModel();
    form = createScene({ document: 'form', size: SMALL });
  });
  afterEach(() => bench.dispose());

  it('refuses a small camera with the granted size', async () => {
    bench = setUpScanner(model, form);
    const error = { code: 'resolution-too-low', granted: SMALL };
    expect(await bench.scanner.start(bench.video)).toEqual({
      success: false,
      error,
    });
    expect(bench.scanner.snapshot).toMatchObject({
      status: 'idle',
      lastError: 'resolution-too-low',
      lastFailure: error,
    });
    expect(bench.scanner.snapshot.camera).toBeUndefined();
  });

  it('loads the model before the camera when asked to, and tells how far it is', async () => {
    bench = setUpScanner(model, form, { camera });
    const { scanner, video, until } = bench;
    const seen: ScannerSnapshot['pageFinding'][] = [];
    scanner.subscribe(({ pageFinding }) => seen.push(pageFinding));
    expect(scanner.snapshot.pageFinding).toEqual({ status: 'not-loaded' });
    valueOf(await scanner.preload());
    expect(scanner.snapshot).toMatchObject({
      status: 'idle',
      pageFinding: { status: 'ready' },
    });
    expect(seen[0]).toEqual({ status: 'loading' });
    const shares = seen.flatMap((finding) =>
      finding.status === 'loading' && finding.progress !== undefined
        ? [finding.progress]
        : [],
    );
    expect(shares).toEqual([...shares].sort((a, b) => a - b));
    expect(shares.at(-1)).toBe(1);

    valueOf(await scanner.start(video));
    await until(({ outline }) => outline !== undefined);
    expect(count(bench, 'model-loaded')).toBe(1);
  }, 60_000);

  it('makes a page of a picture that was taken before the model was there', async () => {
    bench = setUpScanner(model, form, { camera, isAutoCaptureEnabled: false });
    const { scanner, video } = bench;
    const hints: ScannerSnapshot['hint'][] = [];
    scanner.subscribe(({ hint, pageFinding }) => {
      if (pageFinding.status !== 'ready') {
        hints.push(hint);
      }
    });
    valueOf(await scanner.start(video));
    expect(scanner.snapshot.pageFinding.status).toBe('loading');
    expect(valueOf(await scanner.capture()).isDetected).toBe(true);
    // Nobody has looked yet, so nothing is said about the page. Only holding
    // still is asked for: one frame does not tell whether the hand moves.
    expect(
      hints.filter((hint) => hint !== undefined && hint !== 'hold-still'),
    ).toEqual([]);
  }, 60_000);

  it('says that the model did not load, and tries again when asked to', async () => {
    bench = setUpScanner({ ...model, url: '/missing.onnx' }, form, { camera });
    const { scanner, video, until } = bench;
    expect(await scanner.preload()).toMatchObject({
      error: { code: 'model-load-failed' },
    });
    expect(scanner.snapshot.pageFinding).toMatchObject({
      status: 'failed',
      error: { code: 'model-load-failed' },
    });
    valueOf(await scanner.start(video));
    await until(({ pageFinding }) => pageFinding.status === 'failed');
    const again = scanner.preload();
    expect(scanner.snapshot.pageFinding.status).toBe('loading');
    expect(await again).toMatchObject({ success: false });
    expect(scanner.snapshot).toMatchObject({
      status: 'running',
      pageFinding: { status: 'failed' },
    });
  }, 60_000);

  it('switches the camera in the middle of a capture, and its light', async () => {
    bench = setUpScanner(model, form, { camera, isAutoCaptureEnabled: false });
    const { scanner, video, until } = bench;
    const constraints: MediaTrackConstraints[] = [];
    vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockImplementation(
      async () => {
        const stream = await bench.camera.getUserMedia();
        const [track] = stream.getVideoTracks();
        const capabilities = track.getCapabilities();
        vi.spyOn(track, 'getCapabilities').mockReturnValue({
          ...capabilities,
          torch: true,
        } as MediaTrackCapabilities);
        vi.spyOn(track, 'applyConstraints').mockImplementation(
          async (constraint = {}) => void constraints.push(constraint),
        );
        return stream;
      },
    );
    expect(await scanner.setTorch(true)).toMatchObject({
      error: { code: 'not-running' },
    });
    valueOf(await scanner.start(video));
    const { id } = valueOf(await scanner.capture());
    valueOf(await scanner.setTorch(true));
    expect(JSON.stringify(constraints)).toContain('"torch":true');
    expect(scanner.snapshot.camera).toMatchObject({
      hasTorch: true,
      isTorchOn: true,
    });

    const interrupted = scanner.capture();
    valueOf(await scanner.start(video, { deviceId: 'other' }));
    expect(await interrupted).toMatchObject({ error: { code: 'aborted' } });
    // The new camera starts dark, and the pages are still there.
    expect(scanner.snapshot).toMatchObject({
      status: 'running',
      camera: { isTorchOn: false },
      pages: [{ id }],
    });
    await until(({ outline }) => outline !== undefined);
    valueOf(await scanner.capture());
    expect(scanner.snapshot.pages).toHaveLength(2);
  }, 60_000);

  it('does not capture a page twice, also after a pause', async () => {
    bench = setUpScanner(model, form, { camera });
    const { scanner, video, until } = bench;
    scanner.pause();
    expect(scanner.snapshot.isPaused).toBe(false);
    valueOf(await scanner.start(video));
    expect(scanner.snapshot.camera).toMatchObject({
      size: SMALL,
      hasTorch: false,
      isTorchOn: false,
    });
    await until(({ pages }) => pages.length === 1);

    scanner.pause();
    expect(scanner.snapshot).toMatchObject({
      isPaused: true,
      status: 'running',
    });
    expect(scanner.snapshot.outline).toBeUndefined();
    expect(await scanner.capture()).toMatchObject({
      error: { code: 'not-running' },
    });
    await wait(300);
    const before = count(bench, 'detection');
    await wait(1200);
    expect(count(bench, 'detection')).toBe(before);

    scanner.resume();
    await until(({ outline }) => outline !== undefined);
    await wait(2500);
    expect(scanner.snapshot.pages).toHaveLength(1);
    expect(scanner.snapshot.autoCapture.isWaitingForChange).toBe(true);
  }, 60_000);

  it('takes a page again for a retake', async () => {
    bench = setUpScanner(model, form, { camera });
    const { scanner, video, until } = bench;
    valueOf(await scanner.start(video));
    await until(({ pages }) => pages.length === 1);
    const [{ id }] = scanner.snapshot.pages;
    scanner.setRetake('nobody');
    expect(scanner.snapshot.retakePageId).toBeUndefined();
    scanner.setRetake(id);
    expect(scanner.snapshot.retakePageId).toBe(id);
    await until(({ pages }) => pages[0]?.id !== id);
    expect(scanner.snapshot.pages).toHaveLength(1);
    expect(scanner.snapshot.retakePageId).toBeUndefined();

    scanner.setRetake(scanner.snapshot.pages[0].id);
    scanner.clearPages();
    expect(scanner.snapshot.retakePageId).toBeUndefined();
  }, 60_000);

  it('closes every picture, runs from a URL and asks for nothing else', async () => {
    const workerUrl = new URL('./scanner.worker.testing.ts', import.meta.url);
    const count = countOpenPictures();
    const requests = vi.spyOn(globalThis, 'fetch');
    bench = setUpScanner(model, form, {
      camera,
      workerUrl,
      capture: { timeLimit: 500 },
      isAutoCaptureEnabled: false,
    });
    const { scanner, video, until } = bench;
    valueOf(await scanner.start(video));
    await until(({ outline }) => outline !== undefined);
    for (let i = 0; i < 4; i++) {
      valueOf(await scanner.capture());
      await wait(300);
    }
    // In the middle of collecting and of a capture.
    await until(({ pictureProgress }) => pictureProgress >= 0);
    const last = scanner.capture();
    scanner.stop();
    await last;
    scanner.clearPages();
    await vi.waitFor(
      async () => expect(await count()).toEqual({ page: 0, worker: 0 }),
      { timeout: 10_000 },
    );
    expect(requests).not.toHaveBeenCalled();
    requests.mockRestore();
    const channel = new BroadcastChannel('stillscan-requests');
    const answers = await new Promise<readonly (readonly string[])[]>(
      (resolve) => {
        const lists: string[][] = [];
        channel.onmessage = ({ data }) => {
          lists.push(data as string[]);
          if (lists.length === 2) {
            resolve(lists);
          }
        };
        channel.postMessage('list');
      },
    );
    channel.close();
    // Only one of the two workers loads the model.
    expect(answers.map((list) => list.length).sort()).toEqual([0, 2]);
    const asked = answers.flat();
    expect(asked).toEqual(expect.arrayContaining([wasmUrl, model.url]));
  }, 60_000);

  it('gets a new GPU when the old one is taken away', async () => {
    bench = setUpScanner(model, form, {
      camera,
      workerUrl: new URL('./scanner.worker.testing.ts', import.meta.url),
      isAutoCaptureEnabled: false,
    });
    const { scanner, video, until } = bench;
    const channel = new BroadcastChannel('stillscan-lose-gpu');
    const loseGpu = async (): Promise<void> => {
      channel.postMessage('now');
      await wait(100);
    };
    valueOf(await scanner.start(video));
    await until(({ pictureProgress }) => pictureProgress > 0);
    await loseGpu();
    const { id } = valueOf(await scanner.capture());
    await loseGpu();
    valueOf(await scanner.setEnhancement(id, { preset: 'grey' }));
    // In the middle of a capture.
    const capture = scanner.capture();
    await wait(50);
    await loseGpu();
    valueOf(await capture);
    await loseGpu();
    valueOf(await scanner.exportSource(id, { maxLongSide: 500 }));
    channel.close();
  }, 60_000);

  /** Starts a scanner and hands out its workers: first the finder, then the maker. */
  const setUpWithWorkers = async (
    run: (workers: readonly Worker[]) => Promise<void>,
  ): Promise<void> => {
    const RealWorker = Worker;
    const workers: Worker[] = [];
    vi.stubGlobal(
      'Worker',
      class extends RealWorker {
        constructor(...args: ConstructorParameters<typeof Worker>) {
          super(...args);
          workers.push(this);
        }
      },
    );
    try {
      bench = setUpScanner(model, form, {
        camera,
        isAutoCaptureEnabled: false,
      });
      valueOf(await bench.scanner.start(bench.video));
      await bench.until(({ outline }) => outline !== undefined);
      await run(workers);
    } finally {
      vi.unstubAllGlobals();
    }
  };

  const breakDown = (worker: Worker): void =>
    void worker.dispatchEvent(new ErrorEvent('error', { message: 'broken' }));

  it('goes on after the maker broke', async () => {
    await setUpWithWorkers(async (workers) => {
      const { scanner, until } = bench;
      const first = valueOf(await scanner.capture());
      expect(workers).toHaveLength(2);
      const interrupted = scanner.capture();
      await wait(0);
      breakDown(workers[1]);
      expect(await interrupted).toMatchObject({
        error: { code: 'worker-failed' },
      });
      expect(scanner.snapshot.status).toBe('running');
      // The pages live on the page and survive.
      valueOf(await scanner.exportPage(first.id));
      await until(({ outline }) => outline !== undefined);
      expect(valueOf(await scanner.capture()).isDetected).toBe(true);
      expect(workers).toHaveLength(3);
      // The finder had nothing to do with it.
      expect(count(bench, 'model-loaded')).toBe(1);
    });
  }, 60_000);

  it('goes on after the finder broke, also in the middle of a capture', async () => {
    await setUpWithWorkers(async (workers) => {
      const { scanner, until } = bench;
      const capture = scanner.capture();
      await wait(0);
      breakDown(workers[0]);
      // The live corners are good enough for this one.
      expect(valueOf(await capture).isDetected).toBe(true);
      expect(scanner.snapshot.lastError).toBe('worker-failed');
      await vi.waitFor(() => expect(count(bench, 'model-loaded')).toBe(2), {
        timeout: 10_000,
      });
      const before = count(bench, 'detection');
      await vi.waitFor(() =>
        expect(count(bench, 'detection')).toBeGreaterThan(before),
      );
      await until(({ outline }) => outline !== undefined);
      expect(workers).toHaveLength(3);
    });
  }, 60_000);

  it('says so when no worker can start', async () => {
    bench = setUpScanner(model, form, { camera, workerUrl: '/missing.js' });
    const { scanner, video, until } = bench;
    valueOf(await scanner.start(video));
    await until(({ lastError }) => lastError === 'worker-failed');
    expect(await scanner.capture()).toMatchObject({
      error: { code: 'worker-failed' },
    });
  });

  it('can be disposed while everything is still starting', async () => {
    for (const delay of [0, 30, 150, 600]) {
      bench = setUpScanner(model, form, { camera });
      const started = bench.scanner.start(bench.video);
      const imported = bench.scanner.importImage(new Blob(['x']));
      await wait(delay);
      bench.dispose();
      expect((await imported).success).toBe(false);
      await started;
      expect(bench.video.srcObject).toBeNull();
    }
  });
});
