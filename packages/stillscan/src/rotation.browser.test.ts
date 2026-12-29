import {
  createFrame,
  quadFromPoints,
  quadFromSize,
  succeed,
  type Frame,
  type ModelDefinition,
  type PageRotation,
  type Quad,
  type Stages,
} from '@stillscan/core';
import { canScan, valueOf } from './bench.testing';
import { createScanner } from './create-scanner';
import type { ScannerDiagnostic } from './options';
import type { Scanner } from './scanner';

const PHOTO = { width: 100, height: 70 };

/** Red grows to the right, green downwards, so no rotation and no mirror looks like another. */
const colourAt = (x: number, y: number): readonly number[] => [
  60 + x,
  60 + y * 2,
  130,
  255,
];

const rectangle = (
  left: number,
  top: number,
  right: number,
  bottom: number,
): Quad =>
  quadFromPoints([
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ]);

/** Where the photo shows its page: 60 x 40. */
const PAGE = rectangle(10, 20, 70, 60);

const ROTATIONS: readonly PageRotation[] = [0, 90, 180, 270];

interface Picture {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

const paint = (
  width: number,
  height: number,
  colour: (x: number, y: number) => readonly number[],
): ImageData => {
  const image = new ImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      image.data.set(colour(x, y), (y * width + x) * 4);
    }
  }
  return image;
};

/** The page inside a rectangle of the photo after a rotation, worked out pixel by pixel. */
const expected = (
  { topLeft: { x: left, y: top }, bottomRight: { x: right, y: bottom } }: Quad,
  rotation: PageRotation,
  change: (colour: readonly number[]) => readonly number[] = (same) => same,
): Picture => {
  const [width, height] = [right - left, bottom - top];
  const isSwapped = rotation === 90 || rotation === 270;
  return paint(
    isSwapped ? height : width,
    isSwapped ? width : height,
    (x, y) => {
      const [fromX, fromY] = {
        0: [x, y],
        90: [y, height - 1 - x],
        180: [width - 1 - x, height - 1 - y],
        270: [width - 1 - y, x],
      }[rotation];
      return change(colourAt(left + fromX, top + fromY));
    },
  );
};

const invert = ([r, g, b]: readonly number[]): readonly number[] => [
  255 - r,
  255 - g,
  255 - b,
  255,
];

const readFile = async (file: Blob): Promise<Picture> => {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext('2d');
  if (!context) {
    throw new Error('no 2D canvas');
  }
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = context.getImageData(0, 0, width, height);
  return { width, height, data };
};

const expectSame = (seen: Picture, wanted: Picture, tolerance = 0): void => {
  expect([seen.width, seen.height]).toEqual([wanted.width, wanted.height]);
  const worst = seen.data.reduce(
    (max, value, i) => Math.max(max, Math.abs(value - wanted.data[i])),
    0,
  );
  expect(worst).toBeLessThanOrEqual(tolerance);
};

const pixelsOf = ({ content, width, height }: Frame): ImageData => {
  if (content.type === 'pixels') {
    return new ImageData(
      new Uint8ClampedArray(content.pixels.data),
      width,
      height,
    );
  }
  const context = new OffscreenCanvas(width, height).getContext('2d');
  if (!context || content.type !== 'bitmap') {
    throw new Error('not a bitmap');
  }
  context.drawImage(content.bitmap, 0, 0);
  return context.getImageData(0, 0, width, height);
};

const toFrame = ({ data, width, height }: ImageData): Frame =>
  createFrame({
    type: 'pixels',
    pixels: {
      format: 'rgba8',
      width,
      height,
      data: new Uint8ClampedArray(data),
    },
  });

/** Never asked for: the test finds the page itself. */
const NO_MODEL = {} as ModelDefinition;

/**
 * The real scanner and its worker with steps that are exact and need no GPU,
 * so that this runs in WebKit too, and every pixel can be foretold.
 */
describe('the rotation of a page', () => {
  let scanner: Scanner;
  let diagnostics: ScannerDiagnostic[];
  /** Makes the next look wait. */
  let holdLook: Promise<void> | undefined;

  const stages: Partial<Stages> = {
    detect: async () => succeed({ found: true, confidence: 1, quad: PAGE }),
    rectify: async ({ frame, quad }) => {
      const { topLeft, bottomRight } = quad;
      const [width, height] = [
        bottomRight.x - topLeft.x,
        bottomRight.y - topLeft.y,
      ];
      const { data, width: rowLength } = pixelsOf(frame);
      const cut = paint(width, height, (x, y) => {
        const at = ((topLeft.y + y) * rowLength + topLeft.x + x) * 4;
        return [...data.subarray(at, at + 4)];
      });
      return succeed({
        frame: toFrame(cut),
        proportions: { aspectRatio: width / height, format: 'custom' },
      });
    },
    // The original as it is, every other look inverted.
    enhance: async ({ frame, steps }) => {
      await holdLook;
      const { data, width, height } = pixelsOf(frame);
      return succeed(
        toFrame(
          paint(width, height, (x, y) => {
            const at = (y * width + x) * 4;
            const colour = [...data.subarray(at, at + 4)];
            return steps.length > 0 ? invert(colour) : colour;
          }),
        ),
      );
    },
  };

  const importPhoto = async (replacePageId?: string): Promise<string> => {
    const canvas = new OffscreenCanvas(PHOTO.width, PHOTO.height);
    canvas
      .getContext('2d')
      ?.putImageData(paint(PHOTO.width, PHOTO.height, colourAt), 0, 0);
    const added = valueOf(
      await scanner.importImage(
        await canvas.convertToBlob({ type: 'image/png' }),
        { ...(replacePageId !== undefined && { replacePageId }) },
      ),
    );
    expect(added).toMatchObject({
      quad: PAGE,
      rotation: 0,
      size: { width: 60, height: 40 },
      proportions: { aspectRatio: 1.5 },
    });
    return added.id;
  };

  const exported = async (id: string, maxLongSide?: number): Promise<Picture> =>
    readFile(
      valueOf(
        await scanner.exportPage(id, {
          format: 'png',
          ...(maxLongSide !== undefined && { maxLongSide }),
        }),
      ),
    );

  beforeEach(() => {
    diagnostics = [];
    holdLook = undefined;
    scanner = createScanner({
      model: NO_MODEL,
      stages,
      enhancement: { preset: 'original' },
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    });
  });
  afterEach(() => scanner.dispose());

  it.each(ROTATIONS)(
    'exports a page rotated by %i degrees',
    async (rotation) => {
      const id = await importPhoto();
      const [before] = scanner.snapshot.pages;
      const page = valueOf(await scanner.setRotation(id, rotation));
      expect(scanner.snapshot.pages).toEqual([page]);
      const wanted = expected(PAGE, rotation);
      expect(page).toEqual({
        ...before,
        rotation,
        size: { width: wanted.width, height: wanted.height },
        proportions: {
          aspectRatio: wanted.width / wanted.height,
          format: 'custom',
        },
      });
      expectSame(await exported(id), wanted);
      // What the corners refer to stays as it is.
      expectSame(
        await readFile(
          valueOf(await scanner.exportSource(id, { format: 'png' })),
        ),
        expected(quadFromSize(PHOTO), 0),
      );
    },
  );

  it('counts from the straightened page, and loses nothing all the way round', async () => {
    const id = await importPhoto();
    const [before] = scanner.snapshot.pages;
    const file = valueOf(await scanner.exportPage(id));
    for (const rotation of [90, 90, 180, 270, 0] as const) {
      valueOf(await scanner.setRotation(id, rotation));
      expectSame(await exported(id), expected(PAGE, rotation));
    }
    expect(scanner.snapshot.pages).toEqual([before]);
    const after = valueOf(await scanner.exportPage(id));
    expect(await after.arrayBuffer()).toEqual(await file.arrayBuffer());
  });

  it('keeps the rotation with other corners, another look and another place', async () => {
    const id = await importPhoto();
    const other = await importPhoto();
    valueOf(await scanner.setRotation(id, 90));

    // Corners in the source's pixels, although the page lies on its side.
    const corners = rectangle(5, 10, 85, 40);
    const cut = valueOf(await scanner.setCorners(id, corners));
    expect(cut).toMatchObject({
      quad: corners,
      sourceSize: PHOTO,
      rotation: 90,
      size: { width: 30, height: 80 },
      proportions: { aspectRatio: 30 / 80 },
    });
    expectSame(await exported(id), expected(corners, 90));

    const grey = valueOf(await scanner.setEnhancement(id, { preset: 'grey' }));
    expect(grey).toMatchObject({
      rotation: 90,
      size: { width: 30, height: 80 },
    });
    expectSame(await exported(id), expected(corners, 90, invert), 2);

    scanner.movePage(id, 1);
    expect(
      scanner.snapshot.pages.map((page) => [page.id, page.rotation]),
    ).toEqual([
      [other, 0],
      [id, 90],
    ]);
    // Back from there it is the page with the new corners.
    expect(valueOf(await scanner.setRotation(id, 0))).toMatchObject({
      size: { width: 80, height: 30 },
      proportions: { aspectRatio: 80 / 30 },
    });
  });

  it('starts at 0 when the page is replaced', async () => {
    const id = await importPhoto();
    valueOf(await scanner.setRotation(id, 270));
    const next = await importPhoto(id);
    expect(scanner.snapshot.pages).toMatchObject([{ id: next, rotation: 0 }]);
    expectSame(await exported(next), expected(PAGE, 0));
  });

  it('rotates a page that was packed into files', async () => {
    const id = await importPhoto();
    await importPhoto();
    await vi.waitFor(
      () =>
        expect(
          diagnostics.filter(({ type }) => type === 'memory'),
        ).toHaveLength(2),
      { timeout: 10_000 },
    );
    const packed = await exported(id);
    const flip = ({ width, height, data }: Picture): Picture =>
      paint(width, height, (x, y) => {
        const at = (width * height - 1 - (y * width + x)) * 4;
        return [...data.subarray(at, at + 4)];
      });
    valueOf(await scanner.setRotation(id, 180));
    expectSame(await exported(id), flip(packed));
    valueOf(await scanner.setRotation(id, 90));
    expectSame(await exported(id), expected(PAGE, 90), 12);
  });

  it('takes one call after the other, also while the page is made again', async () => {
    const id = await importPhoto();
    let goOn = (): void => undefined;
    holdLook = new Promise((resolve) => {
      goOn = resolve;
    });
    const corners = rectangle(0, 0, 50, 20);
    const calls = [
      scanner.setCorners(id, corners),
      scanner.setRotation(id, 90),
      scanner.setRotation(id, 180),
      scanner.setRotation(id, 270),
    ];
    const file = scanner.exportPage(id, { format: 'png' });
    const last = scanner.setRotation(id, 90);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(scanner.snapshot.pages[0]).toMatchObject({
      quad: PAGE,
      rotation: 0,
    });
    goOn();
    expect(
      (await Promise.all(calls)).map((made) => valueOf(made).rotation),
    ).toEqual([0, 90, 180, 270]);
    // The file was asked for before the last rotation.
    expectSame(await readFile(valueOf(await file)), expected(corners, 270));
    expect(scanner.snapshot.pages).toEqual([valueOf(await last)]);
    expect(scanner.snapshot.pages[0]).toMatchObject({
      rotation: 90,
      size: { width: 20, height: 50 },
    });
  });

  it('fails for a page that is not there, or no longer', async () => {
    const unknown = { success: false, error: { code: 'unknown-page' } };
    expect(await scanner.setRotation('page-9', 90)).toMatchObject(unknown);
    const id = await importPhoto();
    let goOn = (): void => undefined;
    holdLook = new Promise((resolve) => {
      goOn = resolve;
    });
    const look = scanner.setEnhancement(id, { preset: 'grey' });
    const waiting = scanner.setRotation(id, 90);
    scanner.removePage(id);
    goOn();
    expect(await look).toMatchObject(unknown);
    expect(await waiting).toMatchObject(unknown);
    scanner.dispose();
    expect(await scanner.setRotation(id, 90)).toMatchObject({
      error: { code: 'aborted' },
    });
  });

  it.each([45, 360, -90, NaN, '90', undefined])(
    'refuses %s and leaves the page as it was',
    async (value) => {
      const id = await importPhoto();
      const page = valueOf(await scanner.setRotation(id, 90));
      expect(
        await scanner.setRotation(id, value as PageRotation),
      ).toMatchObject({
        success: false,
        error: { code: 'export-failed', detail: expect.stringContaining('90') },
      });
      expect(scanner.snapshot.pages).toEqual([page]);
      expectSame(await exported(id), expected(PAGE, 90));
    },
  );

  // Scaling down runs on the GPU.
  it.runIf(canScan)('limits the long side of the rotated page', async () => {
    const id = await importPhoto();
    const upright = await exported(id, 30);
    expect([upright.width, upright.height]).toEqual([30, 20]);
    valueOf(await scanner.setRotation(id, 90));
    const small = await exported(id, 30);
    expect([small.width, small.height]).toEqual([20, 30]);
    // The top left corner has come to the top right.
    expect([...small.data.subarray(19 * 4, 20 * 4)]).toEqual([
      ...upright.data.subarray(0, 4),
    ]);
  });
});
