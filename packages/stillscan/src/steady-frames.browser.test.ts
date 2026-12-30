import {
  mapQuad,
  succeed,
  type ModelDefinition,
  type Quad,
  type Stages,
} from '@stillscan/core';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { loadModel } from './model.testing';
import type { ScannerOptions } from './options';
import { createScene, type Scene } from './simulated-camera.testing';

/** Moves the upper edge down by a share of the page's height. */
const withoutTop = (
  { topLeft, topRight, bottomRight, bottomLeft }: Quad,
  share: number,
): Quad => ({
  topLeft: {
    x: topLeft.x + (bottomLeft.x - topLeft.x) * share,
    y: topLeft.y + (bottomLeft.y - topLeft.y) * share,
  },
  topRight: {
    x: topRight.x + (bottomRight.x - topRight.x) * share,
    y: topRight.y + (bottomRight.y - topRight.y) * share,
  },
  bottomRight,
  bottomLeft,
});

describe.runIf(canScan)('frames that are collected', () => {
  let model: ModelDefinition;
  let letter: Scene;
  let form: Scene;
  let bench: Bench;
  let shown: Scene;
  /** Share of the page's height above the outline that is found. */
  let cut: number;
  let looks: number;

  beforeAll(async () => {
    model = await loadModel();
    const size = { width: 720, height: 960 };
    letter = createScene({ document: 'letter', size });
    form = createScene({ document: 'form', size });
  });
  beforeEach(() => {
    cut = looks = 0;
    shown = letter;
  });
  afterEach(() => bench.dispose());

  const stages: Partial<Stages> = {
    detect: async ({ frame }) => {
      looks++;
      const { x, y } = frame.origin?.offset ?? { x: 0, y: 0 };
      const [quad] = shown.quads;
      return succeed(
        quad
          ? {
              found: true,
              confidence: 1,
              quad: mapQuad(withoutTop(quad, cut), (p) => ({
                x: p.x - x,
                y: p.y - y,
              })),
            }
          : { found: false },
      );
    },
    score: async () => {
      return succeed({ sharpness: 1, brightness: 0.7, noise: 0.006 });
    },
  };

  const start = async (options: Partial<ScannerOptions>): Promise<void> => {
    bench = setUpScanner(model, letter, {
      camera: { minShortSide: 720 },
      ...options,
      stages,
    });
    valueOf(await bench.scanner.start(bench.video));
  };

  /** How often the frames were thrown away during the next looks, however long a computer takes for them. */
  const watchLosses = async (): Promise<number> => {
    let losses = 0;
    let before = bench.scanner.snapshot.pictureProgress;
    const stop = bench.scanner.subscribe(({ pictureProgress }) => {
      losses += pictureProgress < before ? 1 : 0;
      before = pictureProgress;
    });
    const from = looks;
    await vi.waitFor(() => expect(looks).toBeGreaterThan(from + 6), {
      timeout: 15_000,
    });
    stop();
    return losses;
  };

  it('stay when the outline jumps behind the coloured bar of the same page', async () => {
    await start({ isAutoCaptureEnabled: false });
    await bench.until(({ pictureProgress }) => pictureProgress === 1);
    cut = 0.04;
    expect(await watchLosses()).toBe(0);
  }, 60_000);

  it('go when another page lies in the same place', async () => {
    await start({ isAutoCaptureEnabled: false });
    await bench.until(({ pictureProgress }) => pictureProgress === 1);
    shown = form;
    bench.camera.show(form);
    expect(await watchLosses()).toBeGreaterThan(0);
  }, 60_000);

  it('show that a dark page is clear enough to be captured by itself', async () => {
    await start({
      // The simulated page is below this limit and above half of it.
      session: { hints: { brightness: { enter: 0.98, leave: 0.99 } } },
    });
    await bench.until(({ pages }) => pages.length === 1);
  }, 60_000);
});
