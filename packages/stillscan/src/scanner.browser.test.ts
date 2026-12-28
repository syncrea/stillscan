import { mapQuad, quadIoU, type ModelDefinition } from '@stillscan/core';
import { createScanner } from './create-scanner';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { likeness } from './likeness.testing';
import { loadModel, wasmUrl } from './model.testing';
import type { ScannerDiagnostic, ScannerOptions } from './options';
import type { Scanner } from './scanner';
import {
  createScene,
  type Scene,
  type SimulatedCamera,
} from './simulated-camera.testing';

describe.runIf(canScan)('the scanner with a simulated camera', () => {
  let model: ModelDefinition;
  let form: Scene;
  let receipt: Scene;
  let desk: Scene;
  let bench: Bench;
  let camera: SimulatedCamera;
  let scanner: Scanner;
  let video: HTMLVideoElement;
  let diagnostics: readonly ScannerDiagnostic[];

  beforeAll(async () => {
    model = await loadModel();
    // Not the invoice: a model may take its dark blue head for a part of the desk.
    form = createScene({ document: 'form', tilt: { x: 8, y: 6 } });
    receipt = createScene({ document: 'receipt', seed: 2, surface: 'wood' });
    desk = createScene({ seed: 3, frameCount: 2 });
  });

  const setUp = (first: Scene, options: Partial<ScannerOptions> = {}): void => {
    bench = setUpScanner(model, first, options);
    ({ scanner, camera, video, diagnostics } = bench);
  };
  afterEach(() => bench.dispose());

  it('scans two pages from start to dispose', async () => {
    setUp(form);
    expect(valueOf(await scanner.start(video)).size).toEqual(form.size);

    await bench.until(({ outline }) => outline !== undefined);
    expect(scanner.snapshot.outline?.pictureSize).toEqual(form.size);

    // Nobody touches anything: the steady page is captured by itself.
    await bench.until(({ pages }) => pages.length === 1);
    const [first] = scanner.snapshot.pages;
    expect(first).toMatchObject({
      isDetected: true,
      proportions: { format: 'a-series' },
      source: { type: 'camera' },
    });
    const file = valueOf(await scanner.exportPage(first.id));
    const looks = form.page && (await likeness(file, form.page));
    expect(looks).toBeGreaterThan(0.9);

    // Wrong corners make another picture, the right ones bring the page back.
    const inner = mapQuad(first.quad, ({ x, y }) => ({
      x: x * 0.6 + first.sourceSize.width * 0.2,
      y: y * 0.6 + first.sourceSize.height * 0.2,
    }));
    const cut = valueOf(await scanner.setCorners(first.id, inner));
    expect(cut.quad).toEqual(inner);
    expect(cut.size.width).toBeLessThan(first.size.width * 0.7);
    expect(
      valueOf(await scanner.setCorners(first.id, first.quad)).size,
    ).toEqual(first.size);

    const black = valueOf(
      await scanner.setEnhancement(first.id, { preset: 'black-white' }),
    );
    expect(scanner.snapshot.pages[0]).toBe(black);
    const small = valueOf(
      await scanner.exportPage(first.id, { format: 'png', maxLongSide: 600 }),
    );
    expect(small.type).toBe('image/png');

    camera.show(receipt);
    await bench.until(({ pages }) => pages.length === 2);
    const second = scanner.snapshot.pages[1];
    const other = valueOf(await scanner.exportPage(second.id));
    expect(
      receipt.page && (await likeness(other, receipt.page)),
    ).toBeGreaterThan(0.9);

    // The first page is packed by now and still works.
    await vi.waitFor(
      () =>
        expect(
          diagnostics.filter(({ type }) => type === 'memory'),
        ).toHaveLength(2),
      { timeout: 20_000 },
    );
    valueOf(await scanner.setEnhancement(first.id, { preset: 'colour' }));
    const again = valueOf(await scanner.exportPage(first.id));
    expect(form.page && (await likeness(again, form.page))).toBeGreaterThan(
      0.9,
    );
    const source = valueOf(await scanner.exportSource(first.id));
    expect(source.type).toBe('image/jpeg');

    scanner.movePage(second.id, 0);
    expect(scanner.snapshot.pages.map(({ id }) => id)).toEqual([
      second.id,
      first.id,
    ]);
    scanner.removePage(second.id);
    expect(scanner.snapshot.pages).toHaveLength(1);
    expect(await scanner.exportPage(second.id)).toMatchObject({
      error: { code: 'unknown-page' },
    });
    scanner.clearPages();
    expect(scanner.snapshot.pages).toHaveLength(0);
    scanner.dispose();
    expect(await scanner.capture()).toMatchObject({
      error: { code: 'aborted' },
    });
    expect(video.srcObject).toBeNull();
  }, 90_000);

  it('takes the whole picture when there is no page', async () => {
    setUp(desk);
    await scanner.start(video);
    await bench.until(({ hint }) => hint === 'no-page');
    const page = valueOf(await scanner.capture());
    expect(page).toMatchObject({
      isDetected: false,
      sourceSize: desk.size,
      size: desk.size,
    });
  }, 60_000);

  it('gives up a capture when the camera stops, and starts again', async () => {
    setUp(desk);
    expect(await scanner.capture()).toMatchObject({
      error: { code: 'not-running' },
    });
    await scanner.start(video);
    const stopped = scanner.capture();
    scanner.stop();
    expect(await stopped).toMatchObject({ error: { code: 'aborted' } });
    expect(scanner.snapshot).toMatchObject({ status: 'idle', pages: [] });

    valueOf(await scanner.start(video));
    const ended = scanner.capture();
    camera.end();
    expect(await ended).toMatchObject({ error: { code: 'camera-ended' } });
    expect(scanner.snapshot).toMatchObject({
      status: 'idle',
      lastError: 'camera-ended',
    });

    valueOf(await scanner.start(video));
    const disposed = scanner.capture();
    scanner.dispose();
    expect(await disposed).toMatchObject({ error: { code: 'aborted' } });
  }, 60_000);

  it('replaces a page and finds the corners in the kept picture', async () => {
    setUp(form, { isAutoCaptureEnabled: false });
    await scanner.start(video);
    await bench.until(({ outline }) => outline !== undefined);
    const first = valueOf(await scanner.capture());
    // While the page was made nobody looked, so its place has to be found again.
    await bench.until(({ outline }) => outline !== undefined);
    const second = valueOf(await scanner.capture({ replacePageId: first.id }));
    expect(scanner.snapshot.pages).toEqual([second]);
    expect(await scanner.capture({ replacePageId: first.id })).toMatchObject({
      error: { code: 'unknown-page' },
    });
    // The kept picture is a part of the camera's, so only the shape compares.
    const size = second.sourceSize;
    expect(size.width).toBeLessThan(form.size.width);
    const truth = form.quads[0];
    const shift = (quad: typeof second.quad): typeof second.quad =>
      mapQuad(quad, ({ x, y }) => ({
        x: x - quad.topLeft.x,
        y: y - quad.topLeft.y,
      }));
    expect(truth && quadIoU(shift(second.quad), shift(truth))).toBeGreaterThan(
      0.97,
    );
  }, 60_000);

  it('works without the model, only without finding pages', async () => {
    setUp(form, { model: { ...model, url: '/missing.onnx' } });
    valueOf(await scanner.start(video));
    await bench.until(({ lastError }) => lastError === 'model-load-failed');
    expect(scanner.snapshot.status).toBe('running');
    const page = valueOf(await scanner.capture());
    expect(page).toMatchObject({
      isDetected: false,
      sourceSize: form.size,
    });
  }, 60_000);
});

describe('importing', () => {
  let scanner: Scanner;
  afterEach(() => scanner.dispose());

  it('refuses a file that is no picture', async () => {
    scanner = createScanner({ model: await loadModel(), wasmUrl });
    expect(
      await scanner.importImage(new Blob(['text'], { type: 'image/jpeg' })),
    ).toMatchObject({ error: { code: 'image-unreadable' } });
    expect(scanner.snapshot.lastError).toBe('image-unreadable');
  });

  it('makes a page of a photo without a camera', async () => {
    const { frames, page } = createScene({
      document: 'form',
      frameCount: 1,
      tilt: { x: 10, y: -8 },
    });
    const canvas = new OffscreenCanvas(frames[0].width, frames[0].height);
    canvas.getContext('2d')?.putImageData(frames[0], 0, 0);
    const photo = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality: 0.95,
    });
    scanner = createScanner({ model: await loadModel(), wasmUrl });
    const result = await scanner.importImage(photo);
    if (!canScan) {
      expect(result).toMatchObject({
        error: { code: 'graphics-unavailable' },
      });
      return;
    }
    const added = valueOf(result);
    expect(added).toMatchObject({
      isDetected: true,
      source: { type: 'import' },
    });
    const file = valueOf(await scanner.exportPage(added.id));
    expect(page && (await likeness(file, page))).toBeGreaterThan(0.9);
  });
});
