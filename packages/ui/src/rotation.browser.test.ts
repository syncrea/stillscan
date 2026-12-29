import type { PageRotation, Scanner } from '@syncrea/stillscan';
import { userEvent } from 'vitest/browser';
import type { ErrorDetail } from './events';
import type { ScannerLabels } from './labels';
import { DEFAULT_LABELS } from './labels';
import type { SimulatedScanner } from './simulated';
import {
  click,
  createStillScanner,
  eventually,
  findButton,
  findText,
  focused,
  mount,
  openCamera,
  queryButton,
  recordSpoken,
  scanPages,
  spoken,
  visibleText,
} from './testing';

type Review = HTMLElementTagNameMap['stillscan-review'];

const ROTATE = 'Rotate page';
const KEEP = 'Keep page';

interface HeldScanner {
  readonly scanner: Scanner;
  readonly asked: readonly PageRotation[];
  /** Lets the oldest call that waits go on. */
  readonly release: () => void;
}

/** The same scanner, but rotations wait for a `release()`, one after the other. */
const holdRotations = (simulated: SimulatedScanner): HeldScanner => {
  const asked: PageRotation[] = [];
  const waiting: (() => void)[] = [];
  let before: Promise<unknown> = Promise.resolve();
  const setRotation: Scanner['setRotation'] = (id, rotation) => {
    asked.push(rotation);
    const released = new Promise<void>((resolve) => waiting.push(resolve));
    const earlier = before;
    const turn = (async () => {
      await earlier;
      await released;
      return simulated.setRotation(id, rotation);
    })();
    before = turn;
    return turn;
  };
  return {
    scanner: Object.create(simulated, {
      setRotation: { value: setRotation },
    }) as Scanner,
    asked,
    release: () => waiting.shift()?.(),
  };
};

const rotationOf = (scanner: Scanner, index = 0): PageRotation =>
  scanner.snapshot.pages[index].rotation;

const openReview = (
  scanner: Scanner,
  properties: Partial<Review> = {},
): Promise<Review> =>
  mount('stillscan-review', {
    scanner,
    pageId: scanner.snapshot.pages[0].id,
    ...properties,
  });

const isKeepable = (): boolean => queryButton(KEEP)?.disabled === false;

/** Long enough for everything that needs no release. */
const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 60));

describe('the rotate button', () => {
  it('rotates by a quarter clockwise with each tap, and says what is true now', async () => {
    const scanner = await scanPages(1);
    const element = await openReview(scanner);
    for (const [rotation, text] of [
      [90, 'Page rotated by 90 degrees'],
      [180, 'Page rotated by 180 degrees'],
      [270, 'Page rotated by 270 degrees'],
      [0, 'Page no longer rotated'],
    ] as const) {
      await click(ROTATE);
      await eventually(() => expect(spoken(element)).toBe(text));
      expect(rotationOf(scanner)).toBe(rotation);
    }
  });

  it('shows the rotated picture', async () => {
    const scanner = await scanPages(1);
    const element = await openReview(scanner);
    const isWide = (): boolean | undefined => {
      const image = element.shadowRoot?.querySelector('img');
      return image?.naturalWidth
        ? image.naturalWidth > image.naturalHeight
        : undefined;
    };
    await eventually(() => expect(isWide()).toBe(false));
    await click(ROTATE);
    await eventually(() => expect(isWide()).toBe(true));
  });

  it('counts every fast tap, and speaks once', async () => {
    const { scanner, asked, release } = holdRotations(await scanPages(1));
    const element = await openReview(scanner);
    const texts = recordSpoken(element);
    const button = await findButton(ROTATE);
    button.click();
    button.click();
    await settle();
    button.click();
    expect(asked).toEqual([90, 180, 270]);
    release();
    release();
    await eventually(() => expect(rotationOf(scanner)).toBe(180));
    await settle();
    expect(texts).toEqual([]);
    release();
    await eventually(() =>
      expect(texts).toEqual(['Page rotated by 270 degrees']),
    );
    expect(rotationOf(scanner)).toBe(270);
    // The next one counts from there.
    button.click();
    release();
    await eventually(() => expect(texts[1]).toBe('Page no longer rotated'));
  });

  it('counts five taps that come back to a value that is still under way', async () => {
    const { scanner, release } = holdRotations(await scanPages(1));
    await openReview(scanner);
    const button = await findButton(ROTATE);
    for (let i = 0; i < 5; i++) {
      button.click();
    }
    release();
    await eventually(() => expect(rotationOf(scanner)).toBe(90));
    await settle();
    // The first tap also wanted 90, but it is not the last one.
    expect(isKeepable()).toBe(false);
    for (let i = 0; i < 4; i++) {
      release();
    }
    await eventually(() => expect(isKeepable()).toBe(true));
    expect(rotationOf(scanner)).toBe(90);
  });

  it('lets nobody keep the page before the last tap took effect', async () => {
    const { scanner, release } = holdRotations(await scanPages(1));
    const element = await openReview(scanner);
    const kept = vi.fn<(rotation: PageRotation) => void>();
    element.addEventListener('stillscan-keep', () => kept(rotationOf(scanner)));
    const [rotate, keep] = [await findButton(ROTATE), await findButton(KEEP)];
    rotate.click();
    // Before the element had a chance to draw itself.
    keep.click();
    await eventually(() => expect(isKeepable()).toBe(false));
    rotate.click();
    release();
    await eventually(() => expect(rotationOf(scanner)).toBe(90));
    await settle();
    expect(isKeepable()).toBe(false);
    keep.click();
    expect(kept).not.toHaveBeenCalled();
    release();
    await eventually(() => expect(isKeepable()).toBe(true));
    keep.click();
    expect(kept.mock.calls).toEqual([[180]]);
  });

  it('works with the keyboard and keeps the focus', async () => {
    const { scanner, release } = holdRotations(await scanPages(1));
    const element = await openReview(scanner);
    const button = await findButton(ROTATE);
    button.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    await eventually(() => expect(isKeepable()).toBe(false));
    expect(focused()).toBe(button);
    expect(button.disabled).toBe(false);
    expect(getComputedStyle(button).outlineStyle).toBe('solid');
    release();
    release();
    await eventually(() =>
      expect(spoken(element)).toBe('Page rotated by 180 degrees'),
    );
    expect(focused()).toBe(button);
  });

  it('can be left with the keyboard while it works', async () => {
    const { scanner, release } = holdRotations(await scanPages(1));
    await openReview(scanner);
    const button = await findButton(ROTATE);
    button.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.tab();
    expect(focused()).not.toBe(button);
    release();
  });

  it.each([
    ['usual text', '16px', 'Retake', 'Corners'],
    ['enlarged text', '32px', 'Retake', 'Corners'],
    ['long and enlarged words', '32px', 'Neu aufnehmen', 'Ecken anpassen'],
  ])('fits a narrow phone with %s', async (_, size, retake, corners) => {
    const scanner = await scanPages(1);
    const element = await mount(
      'stillscan-review',
      {
        scanner,
        pageId: scanner.snapshot.pages[0].id,
        labels: { review: { retake, corners } },
      },
      { width: 320, height: 640 },
    );
    element.style.setProperty('--stillscan-font-size', size);
    const [first, rotate, last] = await Promise.all(
      [retake, ROTATE, corners].map(async (name) =>
        (await findButton(name)).getBoundingClientRect(),
      ),
    );
    const frame = element.getBoundingClientRect();
    for (const box of [first, rotate, last]) {
      expect(box.left).toBeGreaterThanOrEqual(frame.left);
      expect(box.right).toBeLessThanOrEqual(frame.right);
    }
    const isApart = (a: DOMRect, b: DOMRect): boolean =>
      a.right <= b.left || b.right <= a.left || a.bottom <= b.top;
    expect(isApart(first, rotate)).toBe(true);
    expect(isApart(rotate, last)).toBe(true);
    expect(rotate.width).toBeGreaterThanOrEqual(44);
    expect(rotate.height).toBeGreaterThanOrEqual(44);
    if (size === '16px') {
      expect(new Set([first.top, rotate.top, last.top]).size).toBe(1);
    }
  });
});

describe('the words of the rotate button', () => {
  it('can be replaced', async () => {
    const scanner = await scanPages(1);
    const element = await openReview(scanner, {
      labels: {
        review: {
          rotate: 'Seite drehen',
          rotated: (rotation) => `Um ${rotation} Grad gedreht`,
        },
      },
    });
    await click('Seite drehen');
    await eventually(() => expect(spoken(element)).toBe('Um 90 Grad gedreht'));
    expect(queryButton(ROTATE)).toBeUndefined();
  });

  it('are the English ones in a complete set from before there was a button', async () => {
    const { title, image, notDetected, looks, retake, corners, keep } =
      DEFAULT_LABELS.review;
    const labels: ScannerLabels = {
      ...DEFAULT_LABELS,
      review: { title, image, notDetected, looks, retake, corners, keep },
    };
    const element = await openReview(await scanPages(1), { labels });
    await click(ROTATE);
    await eventually(() =>
      expect(spoken(element)).toBe('Page rotated by 90 degrees'),
    );
  });
});

describe('a rotation that fails', () => {
  const watchErrors = (element: HTMLElement): readonly string[] => {
    const codes: string[] = [];
    element.addEventListener('stillscan-error', (event) =>
      codes.push((event as CustomEvent<ErrorDetail>).detail.error.code),
    );
    return codes;
  };

  it('is reported once, and the next tap counts from what the page has', async () => {
    const simulated = await scanPages(1);
    const { scanner, asked, release } = holdRotations(simulated);
    const element = await openReview(scanner);
    const errors = watchErrors(element);
    const texts = recordSpoken(element);
    const button = await findButton(ROTATE);
    button.click();
    button.click();
    release();
    await eventually(() => expect(rotationOf(scanner)).toBe(90));
    simulated.failNext('setRotation', 'worker-failed');
    release();
    await eventually(() => expect(errors).toEqual(['worker-failed']));
    await eventually(() => expect(isKeepable()).toBe(true));
    expect(texts).toEqual([]);
    expect(rotationOf(scanner)).toBe(90);
    button.click();
    release();
    await eventually(() =>
      expect(texts).toEqual(['Page rotated by 180 degrees']),
    );
    expect(asked).toEqual([90, 180, 180]);
    expect(errors).toHaveLength(1);
  });

  it('is not reported when a later tap brought the page where it should be', async () => {
    const simulated = await scanPages(1);
    const { scanner, release } = holdRotations(simulated);
    const element = await openReview(scanner);
    const errors = watchErrors(element);
    const button = await findButton(ROTATE);
    button.click();
    button.click();
    simulated.failNext('setRotation', 'worker-failed');
    release();
    release();
    await eventually(() =>
      expect(spoken(element)).toBe('Page rotated by 180 degrees'),
    );
    expect(errors).toEqual([]);
    expect(rotationOf(scanner)).toBe(180);
  });

  it('is shown by the scanner element, with words that fit', async () => {
    const scanner = createStillScanner();
    await mount('stillscan-scanner', { scanner });
    await openCamera(scanner);
    await click('Take picture');
    scanner.failNext('setRotation', 'export-failed');
    await click(ROTATE);
    await findText('The page could not be prepared');
    await click('Close message');
    await click(ROTATE);
    await eventually(() => expect(rotationOf(scanner)).toBe(90));
    expect(visibleText()).not.toContain('The page could not be prepared');
  });
});

describe('a page that changes while it is rotated', () => {
  it('leaves nothing behind when another page is shown', async () => {
    const { scanner, asked, release } = holdRotations(await scanPages(2));
    const [first, second] = scanner.snapshot.pages;
    const element = await openReview(scanner);
    const texts = recordSpoken(element);
    await click(ROTATE);
    await click(ROTATE);
    element.pageId = second.id;
    await findText('Check page 2');
    expect(isKeepable()).toBe(true);
    await click(ROTATE);
    expect(asked).toEqual([90, 180, 90]);

    // Back on the first page, whose rotation is still under way.
    element.pageId = first.id;
    await findText('Check page 1');
    expect(isKeepable()).toBe(false);
    element.pageId = second.id;
    await findText('Check page 2');
    release();
    release();
    await eventually(() => expect(rotationOf(scanner)).toBe(180));
    await settle();
    expect(texts).toEqual([]);
    expect(isKeepable()).toBe(false);
    release();
    await eventually(() =>
      expect(texts).toEqual(['Page rotated by 90 degrees']),
    );
    await eventually(() => expect(isKeepable()).toBe(true));
    expect(rotationOf(scanner, 1)).toBe(90);
  });

  it('says nothing about a page that was removed', async () => {
    const { scanner, release } = holdRotations(await scanPages(2));
    const [first, second] = scanner.snapshot.pages;
    const element = await openReview(scanner);
    const failed = vi.fn();
    element.addEventListener('stillscan-error', failed);
    await click(ROTATE);
    scanner.removePage(first.id);
    release();
    await settle();
    expect(failed).not.toHaveBeenCalled();
    element.pageId = second.id;
    await eventually(() => expect(isKeepable()).toBe(true));
    await click(ROTATE);
    release();
    await eventually(() => expect(rotationOf(scanner)).toBe(90));
  });
});

describe('a rotation in the complete scanner', () => {
  const openPage = async (scanner: Scanner, simulated: SimulatedScanner) => {
    const element = await mount('stillscan-scanner', { scanner });
    await openCamera(simulated);
    await click('Take picture');
    await findButton(ROTATE);
    return element;
  };

  it('stays with another look and other corners', async () => {
    const scanner = createStillScanner();
    const element = await openPage(scanner, scanner);
    const part = (name: string): ShadowRoot | null | undefined =>
      element.shadowRoot?.querySelector(name)?.shadowRoot;
    await click(ROTATE);
    await eventually(() => expect(rotationOf(scanner)).toBe(90));
    part('stillscan-review')?.querySelectorAll('input')[2].click();
    await eventually(() =>
      expect(scanner.snapshot.pages[0].enhancement).toEqual({ preset: 'grey' }),
    );
    const before = scanner.snapshot.pages[0];
    await click('Corners');
    const corner = await findButton('Top left corner');
    // The photo as it was taken, although the page lies on its side.
    await eventually(() => {
      const photo = part(
        'stillscan-corner-editor',
      )?.querySelector<HTMLImageElement>('img');
      expect(photo?.naturalWidth).toBeGreaterThan(0);
      expect(photo?.naturalWidth).toBeLessThan(photo?.naturalHeight ?? 0);
    });
    corner.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await click('Apply');
    await findButton(KEEP);
    const [after] = scanner.snapshot.pages;
    expect(after.quad.topLeft.x).toBeGreaterThan(before.quad.topLeft.x);
    expect(after).toMatchObject({
      rotation: 90,
      size: before.size,
      enhancement: { preset: 'grey' },
    });
    await click(ROTATE);
    await eventually(() => expect(rotationOf(scanner)).toBe(180));
  });

  it('is still waited for after a visit to the corners', async () => {
    const simulated = createStillScanner();
    const { scanner, asked, release } = holdRotations(simulated);
    await openPage(scanner, simulated);
    await click(ROTATE);
    await click('Corners');
    await click('Back');
    await findButton(KEEP);
    expect(isKeepable()).toBe(false);
    await click(ROTATE);
    expect(asked).toEqual([90, 180]);
    release();
    release();
    await eventually(() => expect(isKeepable()).toBe(true));
    expect(rotationOf(scanner)).toBe(180);
  });
});
