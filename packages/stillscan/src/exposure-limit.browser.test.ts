import {
  mapQuad,
  succeed,
  type ModelDefinition,
  type Stages,
} from '@stillscan/core';
import {
  createExposureModel,
  type ExposureBehaviour,
  type ExposureModel,
} from '@stillscan/testing';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { loadModel } from './model.testing';
import type { CaptureLight, ScannerDiagnostic } from './options';
import { createScene, type Scene } from './simulated-camera.testing';

describe.runIf(canScan)('the exposure limit in the scanner', () => {
  let model: ModelDefinition;
  let form: Scene;
  let bench: Bench;
  let exposure: ExposureModel;

  beforeAll(async () => {
    model = await loadModel();
    form = createScene({ document: 'form', size: { width: 720, height: 960 } });
  });
  afterEach(() => bench.dispose());

  /** Finds the page wherever the brightness is, and quickly. */
  const detect: Stages['detect'] = async ({ frame }) => {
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

  const start = async (
    behaviour: ExposureBehaviour,
    {
      isAutoCaptureEnabled = true,
      maxExposureTime = 10,
    }: {
      readonly isAutoCaptureEnabled?: boolean;
      readonly maxExposureTime?: number;
    } = {},
  ): Promise<void> => {
    exposure = createExposureModel({ now: () => performance.now(), behaviour });
    bench = setUpScanner(
      model,
      form,
      {
        camera: { minShortSide: 720, maxExposureTime },
        isAutoCaptureEnabled,
        stages: { detect },
      },
      exposure,
    );
    valueOf(await bench.scanner.start(bench.video));
  };

  const all = <T extends ScannerDiagnostic['type']>(
    type: T,
  ): readonly Extract<ScannerDiagnostic, { readonly type: T }>[] =>
    bench.diagnostics.filter(
      (
        diagnostic,
      ): diagnostic is Extract<ScannerDiagnostic, { readonly type: T }> =>
        diagnostic.type === type,
    );
  const lightOf = (index: number): CaptureLight | undefined =>
    all('capture')[index]?.light;
  /** Until the limit is set and nothing changes any more. */
  const untilSettled = (): Promise<void> =>
    bench.until(
      ({ autoCapture }) =>
        !exposure.state().isAutomatic && autoCapture.progress === 0,
    );

  it('takes the picture with the limit, and says which exposure it had', async () => {
    await start('follows');
    await bench.until(({ pages }) => pages.length === 1);
    // On a busy computer the first picture may not have waited for it.
    if (lightOf(0)?.exposureMode === 'automatic') {
      await untilSettled();
      bench.scanner.setRetake(bench.scanner.snapshot.pages[0].id);
    }
    await vi.waitFor(
      () =>
        expect(all('capture').at(-1)?.light).toMatchObject({
          exposureMode: 'manual',
          exposureTime: 10,
          iso: expect.any(Number),
        }),
      30_000,
    );
    // As bright as in automatic mode: the frames are not from the change.
    const { brightness = 0 } = all('capture').at(-1)?.light ?? {};
    expect(brightness).toBeGreaterThan(0.45);

    bench.scanner.stop();
    expect(exposure.requests.at(-1)).toBeUndefined();
  }, 60_000);

  it('confirms by a short try that the camera follows, once the page is taken', async () => {
    await start('follows');
    await vi.waitFor(
      () =>
        expect(all('exposure').some(({ isConfirmed }) => isConfirmed)).toBe(
          true,
        ),
      30_000,
    );
    expect(all('exposure-given-up')).toEqual([]);
    // The page is still there and looks darker for a moment. It is not another one.
    await untilSettled();
    expect(bench.scanner.snapshot.pages.length).toBeLessThanOrEqual(1);
  }, 60_000);

  it('goes on in automatic mode when the camera does not take part', async () => {
    await start('refuses');
    await bench.until(({ pages }) => pages.length === 1);
    await vi.waitFor(
      () =>
        expect(all('exposure-given-up')).toMatchObject([{ reason: 'refused' }]),
      30_000,
    );
    // Nobody knows them, whatever the browser says.
    expect(lightOf(0)).not.toHaveProperty('iso');
    expect(lightOf(0)).toMatchObject({ exposureMode: 'automatic' });
    expect(bench.scanner.snapshot.lastError).toBeUndefined();
  }, 60_000);

  it('takes no picture out of a change when somebody taps in the middle of it', async () => {
    await start('follows', { isAutoCaptureEnabled: false });
    await vi.waitFor(() => expect(all('exposure')).not.toEqual([]), 30_000);
    valueOf(await bench.scanner.capture());
    expect(lightOf(0)?.brightness).toBeGreaterThan(0.45);
  }, 60_000);

  it('leaves the camera alone without the option', async () => {
    await start('follows', { maxExposureTime: 0 });
    await bench.until(({ pages }) => pages.length === 1);
    expect(exposure.requests).toEqual([]);
    expect(lightOf(0)).toMatchObject({ exposureMode: 'automatic' });
  }, 60_000);
});
