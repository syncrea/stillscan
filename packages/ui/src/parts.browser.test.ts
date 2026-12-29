import {
  click,
  createSlowlyProcessingScanner,
  createSlowScanner,
  createStillScanner,
  eventually,
  findButton,
  findText,
  focused,
  mount,
  openCamera,
  PAGE_IN_VIEW,
  queryButton,
  visibleText,
} from './testing';
import type { PageRotation } from '@syncrea/stillscan';
import type { SimulatedScanner } from './simulated';

const spoken = (element: HTMLElement): string | undefined =>
  element.shadowRoot?.querySelector('[role=status]')?.textContent?.trim();

/** A scanner with pages and no element attached to it. */
const scanPages = async (count: number): Promise<SimulatedScanner> => {
  const scanner = createStillScanner();
  scanner.show({ quad: PAGE_IN_VIEW });
  await scanner.start(document.createElement('video'));
  for (let i = 0; i < count; i++) {
    await scanner.capture();
  }
  return scanner;
};

describe('labels', () => {
  it('takes one own text and keeps the others in English', async () => {
    const scanner = createStillScanner();
    const element = await mount('stillscan-scanner', {
      scanner,
      labels: {
        hints: { 'hold-still': 'Nicht bewegen' },
        camera: { openPages: (count) => `Fertig, ${count}` },
      },
    });
    await openCamera(scanner);
    await findText('Nicht bewegen');
    const viewfinder = element.shadowRoot?.querySelector(
      'stillscan-viewfinder',
    ) as HTMLElement;
    await eventually(() => expect(spoken(viewfinder)).toBe('Nicht bewegen'));
    scanner.show({ hint: 'no-page' });
    await findText('Point the camera at a page');
    await click('Take picture');
    await click('Keep page');
    await findButton('Fertig, 1');
  });
});

describe('stillscan-viewfinder', () => {
  it('tells what to do when the page was captured already', async () => {
    const scanner = createStillScanner();
    const element = await mount('stillscan-viewfinder', { scanner });
    await element.start();
    scanner.show({
      quad: PAGE_IN_VIEW,
      hint: 'ready',
      isWaitingForChange: true,
    });
    await findText('Show the next page');
    await click('Auto');
    await findText('Ready. Tap the button');
  });

  it('draws the outline where the page is in the picture', async () => {
    const scanner = createStillScanner();
    // Same proportions as the picture, so it fills the view exactly.
    const element = await mount('stillscan-viewfinder', { scanner });
    scanner.show({ quad: PAGE_IN_VIEW, hint: 'hold-still' });
    await element.start();
    await eventually(() => {
      const view = element.shadowRoot?.querySelector('.view') as HTMLElement;
      const [left, top] = (
        element.shadowRoot?.querySelector('.page')?.getAttribute('points') ?? ''
      )
        .split(/[ ,]/)
        .map(Number);
      const scale = Math.max(view.clientWidth / 1080, view.clientHeight / 1920);
      const x = (view.clientWidth - 1080 * scale) / 2 + 0.15 * 1080 * scale;
      const y = (view.clientHeight - 1920 * scale) / 2 + 0.19 * 1920 * scale;
      expect(left).toBeCloseTo(x, 0);
      expect(top).toBeCloseTo(y, 0);
    });
  });
});

describe('stillscan-viewfinder before pages can be found', () => {
  const PREPARING = 'Getting ready to find pages';

  it('says so, with how far it is, and goes on to the hints', async () => {
    const scanner = createStillScanner();
    const element = await mount('stillscan-viewfinder', { scanner });
    scanner.show({ quad: PAGE_IN_VIEW, hint: 'hold-still' });
    scanner.showPageFinding({ status: 'loading' });
    await element.start();
    await findText(PREPARING);
    const line = (): string | undefined =>
      element.shadowRoot
        ?.querySelector<HTMLElement>('.quality')
        ?.style.getPropertyValue('transform');
    expect(line()).toBeUndefined();
    expect(element.shadowRoot?.querySelector('.spinner')).not.toBeNull();
    scanner.showPageFinding({ status: 'loading', progress: 0.4 });
    await eventually(() => expect(line()).toBe('scaleX(0.4)'));
    await eventually(() => expect(spoken(element)).toBe(PREPARING));
    scanner.showPageFinding({ status: 'ready' });
    await findText('Hold still');
    expect(
      element.shadowRoot?.querySelector('.hint')?.textContent,
    ).not.toContain(PREPARING);
  });

  it('says nothing when it takes no time', async () => {
    const scanner = createStillScanner();
    const element = await mount('stillscan-viewfinder', { scanner });
    scanner.showPageFinding({ status: 'loading' });
    await element.start();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(visibleText()).not.toContain(PREPARING);
    scanner.showPageFinding({ status: 'ready' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(visibleText()).not.toContain(PREPARING);
  });

  it('says when it failed, still takes pictures, and tries again', async () => {
    const scanner = createStillScanner();
    const element = await mount('stillscan-viewfinder', { scanner });
    scanner.show({ quad: PAGE_IN_VIEW, hint: 'ready' });
    scanner.showPageFinding({
      status: 'failed',
      error: { code: 'model-load-failed' },
    });
    await element.start();
    await findText('The button takes the whole picture');
    await click('Take picture');
    await eventually(() =>
      expect(scanner.snapshot.pages).toMatchObject([{ isDetected: false }]),
    );
    await click('Try again');
    await findText('Ready');
    expect(queryButton('Try again')).toBeUndefined();
  });
});

describe('stillscan-viewfinder while a page is captured', () => {
  type Viewfinder = HTMLElementTagNameMap['stillscan-viewfinder'];

  const open = async (scanner: SimulatedScanner): Promise<Viewfinder> => {
    const element = await mount('stillscan-viewfinder', { scanner });
    scanner.show({
      quad: PAGE_IN_VIEW,
      hint: 'hold-still',
      pictureProgress: 0.6,
    });
    await element.start();
    await eventually(() =>
      // The size alone comes before the first picture.
      expect(find(element, 'video')?.readyState).toBeGreaterThanOrEqual(
        HTMLMediaElement.HAVE_CURRENT_DATA,
      ),
    );
    return element;
  };

  const find = <TName extends keyof HTMLElementTagNameMap>(
    element: HTMLElement,
    name: TName,
  ): HTMLElementTagNameMap[TName] | null | undefined =>
    element.shadowRoot?.querySelector(name);

  const isShown = (element: Element | null | undefined): boolean =>
    element instanceof Element &&
    getComputedStyle(element).visibility === 'visible';

  const isOutlined = (element: HTMLElement): boolean | undefined =>
    element.shadowRoot
      ?.querySelector('.outline')
      ?.classList.contains('is-visible');

  /** What the still shows, coarsely. */
  const pixels = (canvas: HTMLCanvasElement): readonly number[] => {
    const small = document.createElement('canvas');
    small.width = small.height = 8;
    const context = small.getContext('2d');
    context?.drawImage(canvas, 0, 0, 8, 8);
    return [...(context?.getImageData(0, 0, 8, 8).data ?? [])];
  };

  it('asks to hold still and shows how far the picture is', async () => {
    const scanner = createSlowScanner();
    const element = await open(scanner);
    await click('Take picture');
    await findText('Keep holding still');
    const ring = element.shadowRoot?.querySelector<SVGElement>('.ring rect');
    expect(Number(ring?.style.strokeDashoffset)).toBeCloseTo(40, 3);
    expect(isOutlined(element)).toBe(true);
    expect(isShown(find(element, 'canvas'))).toBe(false);
    // Dim light takes longer, so it says why.
    scanner.show({ quad: PAGE_IN_VIEW, hint: 'hold-longer' });
    await findText('Little light. Hold still a bit longer');
  });

  it('says that the picture is taken, and freezes it until the page is ready', async () => {
    const scanner = createSlowlyProcessingScanner();
    const element = await open(scanner);
    const announced: (string | undefined)[] = [];
    const region = element.shadowRoot?.querySelector('[role=status]') as Node;
    new MutationObserver(() => announced.push(spoken(element))).observe(
      region,
      { characterData: true, childList: true, subtree: true },
    );
    await click('Take picture');
    await findText('Picture taken. Preparing the page');
    const canvas = find(element, 'canvas') as HTMLCanvasElement;
    expect(isShown(canvas)).toBe(true);
    const frozen = pixels(canvas);
    expect(Math.max(...frozen.filter((_, i) => i % 4 < 3))).toBeGreaterThan(50);
    expect(isOutlined(element)).toBe(false);
    expect(queryButton('Auto')).toBeUndefined();
    const shutter = queryButton('Take picture');
    expect(shutter?.getAttribute('aria-disabled')).toBe('true');

    // The phone moves away. The camera goes on, but nobody sees it.
    scanner.show({ hint: 'no-page' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(pixels(canvas)).toEqual(frozen);
    expect(find(element, 'video')?.paused).toBe(false);
    shutter?.click();
    expect(visibleText()).toContain('Picture taken. Preparing the page');

    await eventually(() => expect(scanner.snapshot.pages).toHaveLength(1));
    await findText('Point the camera at a page');
    expect(isShown(canvas)).toBe(false);
    expect(canvas.width).toBe(0);
    await findButton('Auto');
    expect(announced).toEqual(['Picture taken. Preparing the page']);
  });

  it('gives the live picture back when the page cannot be made', async () => {
    const scanner = createSlowlyProcessingScanner();
    const element = await open(scanner);
    const failed = vi.fn();
    element.addEventListener('stillscan-error', failed);
    scanner.failNext('capture', 'capture-failed');
    await click('Take picture');
    await findText('Picture taken');
    await findText('Hold still');
    expect(failed).toHaveBeenCalledOnce();
    expect(isShown(find(element, 'canvas'))).toBe(false);
    await eventually(() => expect(isOutlined(element)).toBe(true));
    expect(queryButton('Take picture')?.getAttribute('aria-disabled')).toBe(
      'false',
    );
  });
});

describe('stillscan-corner-editor', () => {
  it('moves a corner with the keyboard and says where it is', async () => {
    const scanner = await scanPages(1);
    const [page] = scanner.snapshot.pages;
    const element = await mount('stillscan-corner-editor', {
      scanner,
      pageId: page.id,
    });
    const applied = vi.fn();
    element.addEventListener('stillscan-corners-applied', applied);
    const corner = await findButton('Top left corner');
    corner.focus();
    const press = (key: string, shiftKey = false): boolean =>
      corner.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey }));
    press('ArrowRight');
    press('ArrowDown', true);
    // 0.15 × 1080 + 1920 / 400, and 0.19 × 1920 + 1920 / 40
    await eventually(() =>
      expect(spoken(element)).toBe(
        'Top left corner: 15% from the left, 22% from the top',
      ),
    );
    await click('Apply');
    await eventually(() => expect(applied).toHaveBeenCalledOnce());
    const { topLeft } = scanner.snapshot.pages[0].quad;
    expect(topLeft.x).toBeCloseTo(166.8, 5);
    expect(topLeft.y).toBeCloseTo(412.8, 5);
  });

  it('shows the magnifier only while a finger is down', async () => {
    const scanner = await scanPages(1);
    const element = await mount('stillscan-corner-editor', {
      scanner,
      pageId: scanner.snapshot.pages[0].id,
    });
    const magnifier = (): Element | null | undefined =>
      element.shadowRoot?.querySelector('.magnifier');
    await eventually(() =>
      expect(element.shadowRoot?.querySelector('.photo')).not.toBeNull(),
    );
    const corner = await findButton('Top right corner');
    // Synthetic pointers cannot be captured.
    corner.setPointerCapture = () => undefined;
    const send = (type: string, clientX: number, clientY: number): boolean =>
      corner.dispatchEvent(
        new PointerEvent(type, { pointerId: 1, clientX, clientY }),
      );
    send('pointerdown', 300, 200);
    await eventually(() => expect(magnifier()?.className).toContain('left'));
    send('pointermove', 280, 220);
    send('pointerup', 280, 220);
    await eventually(() => expect(magnifier()).toBeNull());
  });
});

describe('stillscan-pages', () => {
  it('keeps the focus on a page that moves, and says where it went', async () => {
    const scanner = await scanPages(3);
    const element = await mount('stillscan-pages', { scanner });
    const [first] = scanner.snapshot.pages;
    await click('Move or delete page 1');
    await click('Move later');
    await eventually(() =>
      expect(focused()?.textContent?.trim()).toBe('Move later'),
    );
    expect(scanner.snapshot.pages[1].id).toBe(first.id);
    expect(spoken(element)).toBe('Moved to position 2 of 3');
  });

  it('deletes a page and focuses the one that takes its place', async () => {
    const scanner = await scanPages(2);
    await mount('stillscan-pages', { scanner });
    await click('Move or delete page 1');
    await click('Delete');
    await eventually(() =>
      expect(focused()?.getAttribute('aria-label')).toBe('Open page 1'),
    );
    expect(visibleText()).toContain('1 page');
  });

  it('moves a page by dragging it onto another one', async () => {
    const scanner = await scanPages(3);
    const element = await mount('stillscan-pages', { scanner });
    const opened = vi.fn();
    element.addEventListener('stillscan-open-page', opened);
    const [first] = scanner.snapshot.pages;
    const from = await findButton('Open page 1');
    from.setPointerCapture = () => undefined;
    const target = (await findButton('Open page 3')).getBoundingClientRect();
    const start = from.getBoundingClientRect();
    const send = (type: string, box: DOMRect): boolean =>
      from.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 1,
          pointerType: 'mouse',
          clientX: box.x + 20,
          clientY: box.y + 20,
        }),
      );
    send('pointerdown', start);
    send('pointermove', target);
    send('pointerup', target);
    from.click();
    expect(scanner.snapshot.pages[2].id).toBe(first.id);
    expect(opened).not.toHaveBeenCalled();
  });
});

describe('the rotation of a page in the simulated scanner', () => {
  const readPage = async (
    scanner: SimulatedScanner,
    id: string,
    maxLongSide?: number,
  ): Promise<ImageData> => {
    const file = await scanner.exportPage(id, {
      format: 'png',
      ...(maxLongSide !== undefined && { maxLongSide }),
    });
    if (!file.success) {
      throw new Error(file.error.code);
    }
    const bitmap = await createImageBitmap(file.value);
    const { width, height } = bitmap;
    const context = new OffscreenCanvas(width, height).getContext(
      '2d',
    ) as OffscreenCanvasRenderingContext2D;
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, width, height);
  };

  const pixelAt = ({ data, width }: ImageData, x: number, y: number): string =>
    data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4).join();

  it('is exact and clockwise, and swaps the size', async () => {
    const scanner = await scanPages(1);
    const [page] = scanner.snapshot.pages;
    expect(page.rotation).toBe(0);
    const { width, height } = page.size;
    const upright = await readPage(scanner, page.id);
    for (const rotation of [90, 180, 270, 0] as const) {
      const result = await scanner.setRotation(page.id, rotation);
      const isSwapped = rotation === 90 || rotation === 270;
      const size = isSwapped ? { width: height, height: width } : page.size;
      expect(result).toMatchObject({
        success: true,
        value: { rotation, size },
      });
      const { aspectRatio } = scanner.snapshot.pages[0].proportions;
      expect(aspectRatio).toBeCloseTo(size.width / size.height, 6);
      const image = await readPage(scanner, page.id);
      expect([image.width, image.height]).toEqual([size.width, size.height]);
      let wrong = 0;
      for (let y = 0; y < height; y += 7) {
        for (let x = 0; x < width; x += 7) {
          const [toX, toY] = {
            0: [x, y],
            90: [height - 1 - y, x],
            180: [width - 1 - x, height - 1 - y],
            270: [y, width - 1 - x],
          }[rotation];
          wrong += Number(pixelAt(upright, x, y) !== pixelAt(image, toX, toY));
        }
      }
      expect(wrong).toBe(0);
    }
    expect(scanner.snapshot.pages).toEqual([page]);
  });

  it('stays with other corners, another look and another place, and ends with a retake', async () => {
    const scanner = await scanPages(2);
    const [page, other] = scanner.snapshot.pages;
    await scanner.setRotation(page.id, 90);
    await scanner.setCorners(page.id, page.quad);
    await scanner.setEnhancement(page.id, { preset: 'grey' });
    scanner.movePage(page.id, 1);
    expect(scanner.snapshot.pages).toMatchObject([
      { id: other.id, rotation: 0 },
      {
        id: page.id,
        rotation: 90,
        quad: page.quad,
        sourceSize: page.sourceSize,
        size: { width: page.size.height, height: page.size.width },
      },
    ]);
    const small = await readPage(scanner, page.id, 100);
    expect([small.width, small.height]).toEqual([100, 71]);
    await scanner.capture({ replacePageId: page.id });
    expect(scanner.snapshot.pages[1]).toMatchObject({
      rotation: 0,
      size: page.size,
    });
  });

  it('fails like the real one', async () => {
    const scanner = await scanPages(1);
    const [page] = scanner.snapshot.pages;
    expect(await scanner.setRotation('nothing', 90)).toMatchObject({
      error: { code: 'unknown-page' },
    });
    for (const value of [45, 360, NaN]) {
      expect(
        await scanner.setRotation(page.id, value as PageRotation),
      ).toMatchObject({ error: { code: 'export-failed' } });
    }
    scanner.failNext('setRotation', 'worker-failed');
    expect(await scanner.setRotation(page.id, 90)).toMatchObject({
      error: { code: 'worker-failed' },
    });
    expect(scanner.snapshot.pages).toEqual([page]);
  });

  it.each(['stillscan-review', 'stillscan-pages'] as const)(
    'shows up in %s',
    async (name) => {
      const scanner = await scanPages(1);
      const [page] = scanner.snapshot.pages;
      const element = await mount(name, {
        scanner,
        ...(name === 'stillscan-review' && { pageId: page.id }),
      });
      const isWide = (): boolean | undefined => {
        const image = element.shadowRoot?.querySelector('img');
        return image?.complete && image.naturalWidth > 0
          ? image.naturalWidth > image.naturalHeight
          : undefined;
      };
      await eventually(() => expect(isWide()).toBe(false));
      await scanner.setRotation(page.id, 90);
      await eventually(() => expect(isWide()).toBe(true));
    },
  );
});
