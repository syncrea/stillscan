import type { ModelDefinition } from '@stillscan/core';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { loadModel } from './model.testing';
import { createScene, type Scene } from './simulated-camera.testing';

/**
 * A browser may tell the time 0 for every picture of a live camera. The
 * reports of iPhones look like that: no hint, and no capture by itself.
 */
describe.runIf(canScan)('a browser that does not tell the time', () => {
  let model: ModelDefinition;
  let form: Scene;
  let bench: Bench;

  beforeAll(async () => {
    model = await loadModel();
    form = createScene({ document: 'form', size: { width: 720, height: 960 } });
  });
  afterEach(() => {
    bench.dispose();
    vi.restoreAllMocks();
  });

  it('still gets hints, and a picture by itself', async () => {
    const original = HTMLVideoElement.prototype.requestVideoFrameCallback;
    vi.spyOn(
      HTMLVideoElement.prototype,
      'requestVideoFrameCallback',
    ).mockImplementation(function (this: HTMLVideoElement, callback) {
      return original.call(this, (now, metadata) =>
        callback(now, { ...metadata, mediaTime: 0 }),
      );
    });
    bench = setUpScanner(model, form, { camera: { minShortSide: 720 } });
    const hints = new Set<string>();
    bench.scanner.subscribe(({ hint }) => hint && hints.add(hint));
    valueOf(await bench.scanner.start(bench.video));
    await bench.until(({ pages }) => pages.length === 1);
    expect(hints.size).toBeGreaterThan(0);
    expect(
      bench.diagnostics.find(({ type }) => type === 'capture'),
    ).toMatchObject({ trigger: 'auto' });
  }, 40_000);
});
