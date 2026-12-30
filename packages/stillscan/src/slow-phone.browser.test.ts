import {
  mapQuad,
  succeed,
  type ModelDefinition,
  type Stages,
} from '@stillscan/core';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { loadModel } from './model.testing';
import { forgetPace } from './phone-pace';
import { createScene, type Scene } from './simulated-camera.testing';

const wait = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

describe.runIf(canScan)('a slow phone', () => {
  let model: ModelDefinition;
  let form: Scene;
  let bench: Bench;
  let lookTime: number;
  let isLooking: boolean;
  let looks: number;
  let noise: number;
  /** Frames that were scored while the phone looked for the page. */
  let together: number;

  beforeAll(async () => {
    model = await loadModel();
    form = createScene({ document: 'form', size: { width: 720, height: 960 } });
  });
  beforeEach(() => {
    forgetPace();
    looks = together = 0;
    noise = 0.03;
    isLooking = false;
  });
  afterEach(() => {
    bench.dispose();
    forgetPace();
  });

  const detect: Stages['detect'] = async ({ frame }) => {
    looks++;
    isLooking = true;
    await wait(lookTime);
    isLooking = false;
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
  };
  const score: Stages['score'] = async () => {
    together += isLooking ? 1 : 0;
    await wait(60);
    return succeed({ sharpness: 1, brightness: 0.7, noise });
  };

  const open = async (memory: 'auto' | 'high' = 'auto'): Promise<void> => {
    bench = setUpScanner(model, form, {
      camera: { minShortSide: 720 },
      isAutoCaptureEnabled: false,
      memory,
      stages: { detect, score },
    });
    valueOf(await bench.scanner.start(bench.video));
  };
  const isToldSlow = (): boolean =>
    bench.diagnostics.some(({ type }) => type === 'slow-phone');
  const askedFor = (): number =>
    (
      vi.mocked(navigator.mediaDevices.getUserMedia).mock.lastCall?.[0]
        ?.video as { readonly width: { readonly ideal: number } }
    ).width.ideal;

  it('looks and collects in turns, merges nothing in dim light, and keeps the size of the pictures', async () => {
    lookTime = 420;
    await open();
    await vi.waitFor(() => expect(isToldSlow()).toBe(true), {
      timeout: 15_000,
    });
    // A look that had begun before may still meet a frame.
    await wait(600);
    together = looks = 0;
    await wait(3000);
    expect(together).toBe(0);
    expect(looks).toBeGreaterThan(3);
    const page = valueOf(await bench.scanner.capture());
    expect(page.source).toMatchObject({
      capture: { strategy: 'sharpest', reason: 'not-worth-it' },
    });
    expect(askedFor()).toBe(4096);
    bench.scanner.stop();
    valueOf(await bench.scanner.start(bench.video));
    expect(askedFor()).toBe(4096);
  }, 40_000);

  it('merges a few frames in the dark', async () => {
    lookTime = 420;
    noise = 0.08;
    await open();
    await vi.waitFor(() => expect(isToldSlow()).toBe(true), {
      timeout: 15_000,
    });
    // Before that nobody knows how dark it is, and a single frame has to do.
    await wait(600);
    await bench.until(({ pictureProgress }) => pictureProgress > 0);
    const { source } = valueOf(await bench.scanner.capture());
    expect(source).toMatchObject({ capture: { strategy: 'stacked' } });
    const count = source.type === 'camera' ? source.capture.frameCount : 0;
    expect(count).toBeGreaterThanOrEqual(3);
    expect(count).toBeLessThanOrEqual(4);
  }, 40_000);

  it('takes a picture by itself', async () => {
    lookTime = 420;
    await open();
    await vi.waitFor(() => expect(isToldSlow()).toBe(true), {
      timeout: 15_000,
    });
    const start = performance.now();
    bench.scanner.setAutoCapture(true);
    await bench.until(({ pages }) => pages.length === 1);
    expect(performance.now() - start).toBeLessThan(6000);
  }, 40_000);

  it('is not taken for one that is fast, nor when the app says so', async () => {
    lookTime = 120;
    await open();
    await wait(3000);
    expect(isToldSlow()).toBe(false);
    expect(together).toBeGreaterThan(0);
    bench.dispose();
    lookTime = 420;
    await open('high');
    await wait(3500);
    expect(isToldSlow()).toBe(false);
  }, 40_000);
});
