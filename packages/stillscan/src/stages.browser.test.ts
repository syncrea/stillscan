import {
  createFrame,
  IDENTITY_HOMOGRAPHY,
  mapQuad,
  succeed,
  type Frame,
  type ModelDefinition,
  type PixelImage,
  type Stages,
} from '@stillscan/core';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { loadModel } from './model.testing';
import { createScene, type Scene } from './simulated-camera.testing';

const SMALL = { width: 720, height: 960 };

const plain = (colour: number): Frame => {
  const pixels: PixelImage = {
    format: 'rgba8',
    width: 40,
    height: 60,
    data: new Uint8ClampedArray(40 * 60 * 4).fill(colour),
  };
  return createFrame({ type: 'pixels', pixels });
};

describe.runIf(canScan)('replaced stages', () => {
  let model: ModelDefinition;
  let form: Scene;
  let bench: Bench;
  beforeAll(async () => {
    model = await loadModel();
    form = createScene({ document: 'form', size: SMALL });
  });
  afterEach(() => bench.dispose());

  it('run on the page, together with the built-in ones', async () => {
    const calls = new Set<string>();
    const references = new Set<Frame>();
    let mostEarlier = 0;
    let isStackClosed = false;
    const [quad] = form.quads;
    const stages: Partial<Stages> = {
      detect: async ({ frame }) => {
        calls.add('detect');
        // A picture of the camera comes as it is; the finished one is a part of it.
        const { x, y } = frame.origin?.offset ?? { x: 0, y: 0 };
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
      align: async ({ reference, frames }) => {
        // The same reference is sent once and is the same object every time.
        references.add(reference);
        calls.add('align');
        return succeed(
          frames.map(() => ({
            aligned: true,
            referenceToFrame: IDENTITY_HOMOGRAPHY,
            residual: 0,
          })),
        );
      },
      fuse: async ({ reference }) => {
        let frameCount = 1;
        return succeed({
          add: async ({ earlier, frame }) => {
            frameCount++;
            mostEarlier = Math.max(mostEarlier, earlier.length);
            expect(earlier[0].frame).toBe(reference);
            expect(frame.isClosed).toBe(false);
            return succeed({
              frameCount,
              noise: 0.01 / frameCount,
              sharpness: 1,
              isSettled: true,
            });
          },
          read: async () => {
            calls.add('read');
            const { width, height, content, origin } = reference;
            const context = new OffscreenCanvas(width, height).getContext('2d');
            if (!context || content.type !== 'bitmap') {
              throw new Error('unexpected');
            }
            context.drawImage(content.bitmap, 0, 0);
            const { data } = context.getImageData(0, 0, width, height);
            return succeed(
              createFrame(
                {
                  type: 'pixels',
                  pixels: { format: 'rgba8', width, height, data },
                },
                { ...(origin && { origin }) },
              ),
            );
          },
          close: () => {
            isStackClosed = true;
          },
        });
      },
      enhance: async () => {
        calls.add('enhance');
        return succeed(plain(200));
      },
    };
    // Without a model on purpose: a replaced detection does not need one.
    bench = setUpScanner({ ...model, url: '/missing.onnx' }, form, {
      camera: { minShortSide: 720 },
      // The simulated light is good; this asks for a stack all the same.
      capture: { noiseTarget: 0.002 },
      stages,
    });
    const { scanner, video, until } = bench;
    valueOf(await scanner.start(video));
    await until(({ pages }) => pages.length === 1);
    const [page] = scanner.snapshot.pages;
    expect(page).toMatchObject({
      isDetected: true,
      proportions: { format: 'a-series' },
      size: { width: 40, height: 60 },
      source: { capture: { strategy: 'stacked' } },
    });
    expect([...calls].sort()).toEqual(['align', 'detect', 'enhance', 'read']);
    // One per restart of the stack at most.
    expect(references.size).toBeLessThanOrEqual(4);
    expect(mostEarlier).toBeGreaterThan(1);
    await vi.waitFor(() => expect(isStackClosed).toBe(true));
    expect(scanner.snapshot.lastError).toBeUndefined();
  }, 60_000);

  it('cost a code, not the scanner, when they throw', async () => {
    bench = setUpScanner(model, form, {
      camera: { minShortSide: 720 },
      isAutoCaptureEnabled: false,
      stages: {
        score: async () => {
          throw new Error('a bug of the app');
        },
        rectify: async () => {
          throw new Error('another bug');
        },
      },
    });
    const { scanner, video, until, diagnostics } = bench;
    valueOf(await scanner.start(video));
    await until(({ outline }) => outline !== undefined);
    const failed = await scanner.capture();
    expect(failed).toMatchObject({ error: { code: 'capture-failed' } });
    expect(!failed.success && failed.error.detail).toContain('another bug');
    expect(scanner.snapshot).toMatchObject({
      status: 'running',
      lastError: 'capture-failed',
    });
    expect(diagnostics).toContainEqual(
      expect.objectContaining({ type: 'problem', step: 'score' }),
    );
  }, 60_000);
});
