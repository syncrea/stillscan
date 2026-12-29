import type { ModelDefinition } from '@stillscan/core';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { forgetGraphicsLoss } from './graphics-losses';
import { likeness } from './likeness.testing';
import { loadModel } from './model.testing';
import type { ScannerDiagnostic, ScannerOptions } from './options';
import { createScene, type Scene } from './simulated-camera.testing';
import { holdFrames, type Held } from './turned-frames.testing';

/*
 * What iPhones did in the first tests: the browser took the GPU away, frames
 * at hand turned black, and so did the camera's, all without an error. A
 * page has to be right, or there has to be an error; never a black page.
 */

const SIZE = { width: 720, height: 960 };
const camera = { minShortSide: 720 };
const workerUrl = new URL('./scanner.worker.testing.ts', import.meta.url);

const send = (name: string, data: unknown): void => {
  const channel = new BroadcastChannel(name);
  channel.postMessage(data);
  channel.close();
};

const only = <T extends ScannerDiagnostic['type']>(
  { diagnostics }: Bench,
  wanted: T,
): readonly Extract<ScannerDiagnostic, { readonly type: T }>[] =>
  diagnostics.filter(
    (diagnostic): diagnostic is Extract<ScannerDiagnostic, { type: T }> =>
      diagnostic.type === wanted,
  );

describe.runIf(canScan)('pictures that get lost', () => {
  let model: ModelDefinition;
  let form: Scene;
  let bench: Bench;

  beforeAll(async () => {
    model = await loadModel();
    form = createScene({ document: 'form', size: SIZE });
  });
  beforeEach(forgetGraphicsLoss);
  afterEach(() => {
    bench.dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const setUp = async (
    options: Partial<ScannerOptions> = {},
  ): Promise<void> => {
    bench = setUpScanner(model, form, {
      camera,
      workerUrl,
      isAutoCaptureEnabled: false,
      ...options,
    });
    valueOf(await bench.scanner.start(bench.video));
    await bench.until(({ outline }) => outline !== undefined);
  };

  const lookOf = async (id: string): Promise<number> => {
    const file = valueOf(await bench.scanner.exportPage(id));
    return form.page ? likeness(file, form.page) : 0;
  };

  // From the first draw of a stack through merging and reading to the look of the page.
  it.each([0, 4, 9, 15, 25, 40, 60])(
    'makes a good page when the GPU goes after %i draws, and merges no more',
    async (draws) => {
      await setUp({ capture: { noiseTarget: 0, noisyTimeLimit: 1000 } });
      send('stillscan-lose-gpu', draws);
      const first = valueOf(await bench.scanner.capture());
      expect(await lookOf(first.id)).toBeGreaterThan(0.85);
      // With few draws of a page the loss may only come with this one.
      const second = valueOf(await bench.scanner.capture());
      expect(await lookOf(second.id)).toBeGreaterThan(0.85);
      expect(only(bench, 'graphics-lost').length).toBeGreaterThan(0);

      const third = valueOf(await bench.scanner.capture());
      expect(third.source).toMatchObject({
        capture: { strategy: 'sharpest', reason: 'unsafe-to-merge' },
      });

      // The next scanner is on the same phone.
      bench.dispose();
      await setUp({ capture: { noiseTarget: 0 } });
      expect(valueOf(await bench.scanner.capture()).source).toMatchObject({
        capture: { reason: 'unsafe-to-merge' },
      });
    },
    90_000,
  );

  it('says so instead of handing out a page of an empty picture', async () => {
    await setUp();
    const { scanner } = bench;
    const good = valueOf(await scanner.capture());
    await bench.until(({ outline }) => outline !== undefined);
    send('stillscan-empty-bitmaps', true);
    expect(await scanner.capture()).toMatchObject({
      error: {
        code: 'graphics-lost',
        detail: expect.stringMatching(
          /^the page came out black: source 0\.[1-9]\d, straightened 0\.00, finished 0\.00$/,
        ),
      },
    });
    expect(scanner.snapshot).toMatchObject({
      pages: [{ id: good.id }],
      lastError: 'graphics-lost',
    });
    send('stillscan-empty-bitmaps', false);
    await bench.until(({ outline }) => outline !== undefined);
    expect(await lookOf(valueOf(await scanner.capture()).id)).toBeGreaterThan(
      0.85,
    );
  }, 60_000);

  it('saves memory only when asked to, or after a loss', async () => {
    const askedFor = (): number =>
      (
        vi.mocked(navigator.mediaDevices.getUserMedia).mock.lastCall?.[0]
          ?.video as { readonly width: { readonly ideal: number } }
      ).width.ideal;
    const packed = async (): Promise<number> => {
      const before = only(bench, 'memory').length;
      const page = valueOf(await bench.scanner.capture());
      await vi.waitFor(
        () => expect(only(bench, 'memory').length).toBeGreaterThan(before),
        { timeout: 10_000 },
      );
      expect(await lookOf(page.id)).toBeGreaterThan(0.85);
      return only(bench, 'memory').at(-1)?.pageBytes ?? 0;
    };
    // A phone that copes notices nothing.
    await setUp();
    expect(askedFor()).toBe(4096);
    expect(await packed()).toBeGreaterThan(4_000_000);
    bench.dispose();

    await setUp({ memory: 'low' });
    expect(askedFor()).toBe(2560);
    expect(await packed()).toBeLessThan(1_500_000);
    bench.dispose();

    await setUp();
    expect(askedFor()).toBe(4096);
    send('stillscan-lose-gpu', 0);
    expect(await packed()).toBeLessThan(1_500_000);
    bench.scanner.stop();
    valueOf(await bench.scanner.start(bench.video));
    expect(askedFor()).toBe(2560);
  }, 90_000);

  it('does not merge in Safari', async () => {
    holdFrames(() => ({ turn: 90 }));
    await setUp({ capture: { noiseTarget: 0 } });
    const page = valueOf(await bench.scanner.capture());
    expect(page.source).toMatchObject({
      capture: { reason: 'unsafe-to-merge' },
    });
    expect(await lookOf(page.id)).toBeGreaterThan(0.85);
  }, 60_000);

  /** What the video element and the frames show when the browser has lost them. */
  const black: Scene = {
    size: SIZE,
    frames: [new ImageData(SIZE.width, SIZE.height)],
    quads: [undefined],
  };

  it('opens the camera again when its pictures are black', async () => {
    holdFrames(() => ({ turn: 90 }));
    await setUp();
    vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockImplementation(() => {
      bench.camera.show(form);
      return bench.camera.getUserMedia();
    });
    bench.camera.show(black);
    await vi.waitFor(
      () =>
        expect(only(bench, 'camera-restarted')).toEqual([
          { type: 'camera-restarted', reason: 'black-pictures' },
        ]),
      { timeout: 30_000 },
    );
    await bench.until(({ outline }) => outline !== undefined);
    const page = valueOf(await bench.scanner.capture());
    expect(await lookOf(page.id)).toBeGreaterThan(0.85);
  }, 60_000);

  it('gives up with an error when the pictures stay black', async () => {
    holdFrames(() => ({ turn: 90 }));
    await setUp();
    bench.camera.show(black);
    await bench.until(({ lastError }) => lastError === 'camera-ended', 50_000);
    expect(only(bench, 'camera-restarted')).toHaveLength(3);
    expect(bench.scanner.snapshot).toMatchObject({ status: 'idle', pages: [] });
  }, 60_000);

  it('waits through a moment without a picture', async () => {
    let held: Held = { turn: 0 };
    const failures: unknown[] = [];
    const onError = (event: ErrorEvent): void => void failures.push(event);
    window.addEventListener('error', onError);
    let missed = 0;
    holdFrames(() => {
      missed += held.isMissing ? 1 : 0;
      return held;
    });
    await setUp();
    held = { turn: 0, isMissing: true };
    await vi.waitFor(() => expect(missed).toBeGreaterThan(5));
    held = { turn: 0 };
    const seen = only(bench, 'detection').length;
    await vi.waitFor(() =>
      expect(only(bench, 'detection').length).toBeGreaterThan(seen),
    );
    expect(bench.scanner.snapshot.status).toBe('running');
    expect(bench.scanner.snapshot.lastError).toBeUndefined();
    window.removeEventListener('error', onError);
    expect(failures).toEqual([]);
  }, 60_000);
});
