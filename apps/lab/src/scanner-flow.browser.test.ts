/** The scanner element on the real SDK, from the first tap to the finished files. Only the camera is simulated. */
import {
  createScanner,
  type Scanner,
  type ScannerOptions,
} from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';
import '@syncrea/stillscan-ui';
import type { CompleteDetail, ScannedPage } from '@syncrea/stillscan-ui';
import wasmFile from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { page, userEvent } from 'vitest/browser';
import {
  loadSimulation,
  type Scene,
  type SimulatedCamera,
} from './simulation.testing';

/** WebKit on Linux has neither a camera nor WebGL in workers. */
const canScan = navigator.userAgent.includes('Chrome');

/** Taking a picture takes about a second here, and several on a busy CI machine. */
const PATIENCE = { timeout: 30_000 };

const button = (name: string): ReturnType<typeof page.getByRole> =>
  page.getByRole('button', { name, exact: true });
const tap = (name: string): Promise<void> => button(name).click(PATIENCE);
const sees = (text: string): Promise<void> =>
  expect.element(page.getByText(text).first(), PATIENCE).toBeVisible();

/** Which of red and green is stronger in the coloured head of a form. */
const headColour = async (
  picture: ImageBitmapSource,
): Promise<'red' | 'green'> => {
  const bitmap = await createImageBitmap(picture);
  const context = new OffscreenCanvas(1, 1).getContext('2d');
  if (!context) {
    throw new Error('no 2D canvas');
  }
  const { width, height } = bitmap;
  context.drawImage(bitmap, width / 2, height * 0.08, 1, 1, 0, 0, 1, 1);
  bitmap.close();
  const [red, green] = context.getImageData(0, 0, 1, 1).data;
  return red > green ? 'red' : 'green';
};

describe.runIf(canScan)('the scanner element on the real SDK', () => {
  let simulation: Awaited<ReturnType<typeof loadSimulation>>;
  let form: Scene;
  let otherForm: Scene;
  let desk: Scene;
  let camera: SimulatedCamera;
  let scanner: Scanner;
  let getUserMedia: ReturnType<typeof vi.fn<MediaDevices['getUserMedia']>>;
  let element: HTMLElementTagNameMap['stillscan-scanner'];
  const completed = vi.fn<(pages: readonly ScannedPage[]) => void>();

  beforeAll(async () => {
    simulation = await loadSimulation();
    const { createScene } = simulation;
    // The same view of two documents. Others can cost the final picture a
    // corner in some crops, which the SDK's own tests are about.
    form = createScene({ document: 'form', tilt: { x: 8, y: 6 } });
    otherForm = createScene({
      document: 'form',
      seed: 5,
      tilt: { x: 8, y: 6 },
    });
    desk = createScene({ seed: 3, frameCount: 2 });
    await page.viewport(390, 844);
  }, 60_000);

  const open = (scene: Scene, options: Partial<ScannerOptions> = {}): void => {
    camera = simulation.createSimulatedCamera(scene);
    getUserMedia = vi
      .spyOn(navigator.mediaDevices, 'getUserMedia')
      .mockImplementation(camera.getUserMedia);
    scanner = createScanner({
      model: docaligner(),
      wasmUrl: new URL(wasmFile, location.href),
      ...options,
    });
    element = document.createElement('stillscan-scanner');
    element.scanner = scanner;
    element.style.cssText = 'position:fixed;inset:0';
    completed.mockClear();
    element.addEventListener(
      'stillscan-complete',
      ({ detail }: CustomEvent<CompleteDetail>) => completed(detail.pages),
    );
    document.body.append(element);
  };

  afterEach(() => {
    element.remove();
    scanner.dispose();
    camera.dispose();
    vi.restoreAllMocks();
  });

  const pageIds = (): readonly string[] =>
    scanner.snapshot.pages.map(({ id }) => id);

  /** Takes the page away and puts another one there. */
  const swapPage = async (scene: Scene): Promise<void> => {
    camera.show(desk);
    await vi.waitFor(
      () =>
        expect(scanner.snapshot).toMatchObject({
          hint: 'no-page',
          autoCapture: { isWaitingForChange: false },
        }),
      PATIENCE,
    );
    camera.show(scene);
  };

  const finish = async (): Promise<readonly ScannedPage[]> => {
    await tap('Done');
    await vi.waitFor(() => expect(completed).toHaveBeenCalledOnce(), PATIENCE);
    return completed.mock.calls[0][0];
  };

  /** The right document, straight and whole. A single wrong corner lowers the likeness to about 0.85. */
  const expectDocument = async (
    { image }: ScannedPage,
    { page: truth }: Scene,
  ): Promise<void> => {
    if (!truth) {
      throw new Error('this scene has no document');
    }
    const clean = new ImageData(
      new Uint8ClampedArray(truth.data),
      truth.width,
      truth.height,
    );
    expect(await simulation.likeness(image, truth)).toBeGreaterThan(0.9);
    // The forms are alike but for the colour of their heads.
    expect(await headColour(image)).toBe(await headColour(clean));
  };

  const choosePhoto = async ({ frames: [frame] }: Scene): Promise<void> => {
    const canvas = new OffscreenCanvas(frame.width, frame.height);
    canvas.getContext('2d')?.putImageData(frame, 0, 0);
    const photo = await canvas.convertToBlob({ type: 'image/jpeg' });
    const input = element.shadowRoot?.querySelector('input[type=file]');
    await userEvent.upload(
      input as HTMLInputElement,
      new File([photo], 'photo.jpg', { type: photo.type }),
    );
  };

  it('scans, corrects, retakes and sorts pages', async () => {
    open(form);
    await tap('Start camera');

    // Nobody touches the shutter.
    await expect.element(button('Keep page'), PATIENCE).toBeVisible();
    expect(scanner.snapshot).toMatchObject({
      status: 'running',
      isPaused: true,
    });
    const [{ quad, isDetected }] = scanner.snapshot.pages;
    expect(isDetected).toBe(true);

    await page.getByText('Grey', { exact: true }).click({ force: true });
    await vi.waitFor(
      () =>
        expect(scanner.snapshot.pages[0].enhancement).toEqual({
          preset: 'grey',
        }),
      PATIENCE,
    );

    const moveCorner = async (keys: string): Promise<void> => {
      await tap('Corners');
      const corner = button('Top left corner');
      await expect.element(corner, PATIENCE).toBeVisible();
      (corner.element() as HTMLElement).focus();
      await userEvent.keyboard(keys);
      await tap('Apply');
      await expect.element(button('Keep page'), PATIENCE).toBeVisible();
    };
    await moveCorner('{Shift>}{ArrowRight}{ArrowRight}{/Shift}');
    const moved = scanner.snapshot.pages[0].quad;
    expect(moved.topLeft.x).toBeGreaterThan(quad.topLeft.x + 20);
    expect(moved.bottomRight).toEqual(quad.bottomRight);
    await moveCorner('{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}');
    expect(scanner.snapshot.pages[0].quad.topLeft.x).toBeCloseTo(
      quad.topLeft.x,
      3,
    );

    // The same page is still in view, and is not taken twice.
    await tap('Keep page');
    await sees('Show the next page');
    await swapPage(otherForm);
    await tap('Keep page');
    await tap('Finish, 2 pages');
    const [first, second] = pageIds();

    // By itself, although the camera has just taken this very page.
    await tap('Open page 2');
    await tap('Retake');
    await tap('Keep page');
    const [, retaken] = pageIds();
    expect(pageIds()).toEqual([first, retaken]);
    expect(retaken).not.toBe(second);

    // By hand.
    await tap('Open page 1');
    camera.show(form);
    scanner.setAutoCapture(false);
    await tap('Retake');
    // Until the first look after the pause, the scanner only knows where the last page was.
    await vi.waitFor(
      () => expect(scanner.snapshot.outline).toBeDefined(),
      PATIENCE,
    );
    await sees('Ready. Tap the button');
    await tap('Take picture');
    await tap('Keep page');
    expect(pageIds()).toHaveLength(2);
    expect(pageIds()).not.toContain(first);
    expect(pageIds()[1]).toBe(retaken);

    await tap('Move or delete page 2');
    await tap('Move earlier');
    expect(pageIds()[0]).toBe(retaken);
    // The camera was never opened again.
    expect(getUserMedia).toHaveBeenCalledOnce();

    const pages = await finish();
    expect(pages).toHaveLength(2);
    await expectDocument(pages[0], otherForm);
    await expectDocument(pages[1], form);
    expect(scanner.snapshot).toMatchObject({ status: 'idle', pages: [] });
  }, 180_000);

  it('takes a photo when the camera is blocked, and the camera once it is allowed', async () => {
    open(otherForm);
    getUserMedia.mockRejectedValueOnce(
      new DOMException('blocked', 'NotAllowedError'),
    );
    await tap('Start camera');
    await sees('The camera is blocked');
    await choosePhoto(form);
    await tap('Keep page');
    expect(scanner.snapshot.pages[0]).toMatchObject({
      isDetected: true,
      source: { type: 'import' },
    });
    await tap('Add page');
    await tap('Keep page');
    await tap('Finish, 2 pages');
    const pages = await finish();
    await expectDocument(pages[0], form);
    await expectDocument(pages[1], otherForm);
  }, 120_000);

  it('keeps the pages when the camera ends, and goes on afterwards', async () => {
    open(form);
    await tap('Start camera');
    await tap('Keep page');
    await sees('Show the next page');
    camera.end();
    await sees('The camera stopped');
    camera.show(otherForm);
    await tap('Try again');
    await expect.element(button('Keep page'), PATIENCE).toBeVisible();

    // Once more, while the page is being checked.
    camera.end();
    await sees('The camera stopped');
    await tap('Close message');
    await tap('Keep page');
    const pages = await finish();
    expect(pages).toHaveLength(2);
    await expectDocument(pages[0], form);
    await expectDocument(pages[1], otherForm);
  }, 120_000);

  it('says that pages are not found when the model fails before the camera is allowed', async () => {
    open(desk, { model: { ...docaligner(), url: '/missing.onnx' } });
    getUserMedia.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return camera.getUserMedia();
    });
    await tap('Start camera');
    await sees(
      'The page cannot be found automatically. The button takes the whole picture, please check it.',
    );
    expect(scanner.snapshot.status).toBe('running');
    await tap('Take picture');
    await tap('Keep page');
    expect(scanner.snapshot.pages).toMatchObject([{ isDetected: false }]);
  }, 60_000);
});
