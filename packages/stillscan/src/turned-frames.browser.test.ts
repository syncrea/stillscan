import { quadIoU, type ModelDefinition } from '@stillscan/core';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { likeness } from './likeness.testing';
import { loadModel } from './model.testing';
import { createScene, type Scene } from './simulated-camera.testing';
import { holdFrames, type HeldTurn } from './turned-frames.testing';

/** How far the outline may be off: it lags behind a hand that moves a little. */
const MIN_OVERLAP = 0.95;

const liesOverPage = ({ scanner }: Bench, { quads, size }: Scene): boolean => {
  const { outline } = scanner.snapshot;
  const [truth] = quads;
  return (
    outline !== undefined &&
    truth !== undefined &&
    outline.pictureSize.width === size.width &&
    outline.pictureSize.height === size.height &&
    quadIoU(outline.quad, truth) > MIN_OVERLAP
  );
};

const lookOfPage = async (
  { scanner }: Bench,
  { page }: Scene,
  index = 0,
): Promise<number> => {
  const { id } = scanner.snapshot.pages[index];
  const file = valueOf(await scanner.exportPage(id));
  return page ? likeness(file, page) : 0;
};

/** Rotates a file back with a canvas, so that it can be compared. */
const rotateBack = async (file: Blob, degrees: number): Promise<Blob> => {
  const bitmap = await createImageBitmap(file);
  const canvas = new OffscreenCanvas(bitmap.height, bitmap.width);
  const context = canvas.getContext('2d');
  context?.translate(canvas.width / 2, canvas.height / 2);
  context?.rotate((-degrees * Math.PI) / 180);
  context?.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  return canvas.convertToBlob();
};

describe.runIf(canScan)('a browser that hides how its frames lie', () => {
  let model: ModelDefinition;
  let upright: Scene;
  let across: Scene;
  let bench: Bench;

  beforeAll(async () => {
    model = await loadModel();
    upright = createScene({ document: 'form', tilt: { x: 8, y: 6 } });
    across = createScene({
      document: 'receipt',
      seed: 2,
      surface: 'wood',
      size: { width: 1440, height: 1080 },
    });
  });
  afterEach(() => {
    bench.dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each<HeldTurn>([0, 90, 180, 270])(
    'scans by itself and upright with frames that need %i degrees',
    async (turn) => {
      holdFrames(() => ({ turn }));
      bench = setUpScanner(model, upright);
      const { scanner, video, until } = bench;
      expect(valueOf(await scanner.start(video)).size).toEqual(upright.size);
      await until(() => liesOverPage(bench, upright));
      await until(({ pages }) => pages.length === 1);
      const [page] = scanner.snapshot.pages;
      expect(page.isDetected).toBe(true);
      expect(page.size.height).toBeGreaterThan(page.size.width);
      expect(await lookOfPage(bench, upright)).toBeGreaterThan(0.9);
      const found = bench.diagnostics.filter(
        ({ type }) => type === 'frames-turned',
      );
      expect(found).toContainEqual(expect.objectContaining({ turn }));
      expect(
        bench.diagnostics.find(({ type }) => type === 'capture'),
      ).toMatchObject({
        brightness: {
          source: expect.closeTo(0.8, 0),
          straightened: expect.closeTo(0.8, 0),
          finished: expect.closeTo(0.9, 0),
        },
      });
    },
    90_000,
  );

  it.each([
    [90, 90],
    [90, 270],
    [270, 90],
  ] as const)(
    'rotates a page by hand, frames that need %i degrees and a page by %i',
    async (turn, rotation) => {
      holdFrames(() => ({ turn }));
      bench = setUpScanner(model, upright);
      const { scanner, video, until } = bench;
      valueOf(await scanner.start(video));
      await until(({ pages }) => pages.length === 1);
      const [page] = scanner.snapshot.pages;
      expect(page.rotation).toBe(0);
      const rotated = valueOf(await scanner.setRotation(page.id, rotation));
      expect(rotated).toEqual({
        ...page,
        rotation,
        size: { width: page.size.height, height: page.size.width },
        proportions: {
          format: page.proportions.format,
          aspectRatio: expect.closeTo(1 / page.proportions.aspectRatio, 6),
        },
      });
      const file = valueOf(await scanner.exportPage(page.id));
      expect(
        upright.page &&
          (await likeness(await rotateBack(file, rotation), upright.page)),
      ).toBeGreaterThan(0.9);

      // The same paper again: the new picture knows nothing of the rotation.
      await until(({ outline }) => outline !== undefined);
      const again = valueOf(await scanner.capture({ replacePageId: page.id }));
      expect(scanner.snapshot.pages).toEqual([again]);
      expect(again.rotation).toBe(0);
      expect(again.size.height).toBeGreaterThan(again.size.width);
      expect(await lookOfPage(bench, upright)).toBeGreaterThan(0.9);
    },
    90_000,
  );

  it('goes on when the phone is turned', async () => {
    let turn: HeldTurn = 90;
    holdFrames(() => ({ turn }));
    bench = setUpScanner(model, upright);
    const { scanner, camera, video, until } = bench;
    valueOf(await scanner.start(video));
    await until(({ pages }) => pages.length === 1);

    turn = 180;
    camera.show(across);
    window.dispatchEvent(new Event('orientationchange'));
    await until(() => liesOverPage(bench, across));
    await until(({ pages }) => pages.length === 2);
    expect(await lookOfPage(bench, across, 1)).toBeGreaterThan(0.9);

    // Back, without an event: some phones do not tell, for example with a locked screen.
    turn = 0;
    camera.show(upright);
    await until(() => liesOverPage(bench, upright));
  }, 120_000);

  it('gives the stages of an app upright frames', async () => {
    holdFrames(() => ({ turn: 90 }));
    const seen: string[] = [];
    bench = setUpScanner(model, upright, {
      stages: {
        detect: async ({ frame }) => {
          const { content, width, height } = frame;
          seen.push(`${content.type} ${width} x ${height}`);
          return { success: true, value: { found: false } };
        },
      },
    });
    valueOf(await bench.scanner.start(bench.video));
    await bench.until(() => seen.length > 0);
    expect(seen[0]).toBe('bitmap 1080 x 1440');
  }, 60_000);
});
