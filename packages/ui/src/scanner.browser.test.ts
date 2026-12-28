import type { ScannerError } from '@syncrea/stillscan';
import type { CompleteDetail, ErrorDetail } from './events';
import { createSimulatedScanner, type SimulatedScanner } from './simulated';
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

const scanPage = async (): Promise<void> => {
  await click('Take picture');
  await click('Keep page');
};

describe('stillscan-scanner', () => {
  it('scans several pages and hands the images to the app', async () => {
    const scanner = createStillScanner();
    const element = await mount('stillscan-scanner', { scanner });
    const completed = vi.fn<(detail: CompleteDetail) => void>();
    element.addEventListener('stillscan-complete', ({ detail }) =>
      completed(detail),
    );
    await openCamera(scanner);
    await scanPage();
    await scanPage();
    const [first, second] = scanner.snapshot.pages;
    await click('Finish, 2 pages');
    // Another page needs no new start of the camera.
    await eventually(() => expect(scanner.snapshot.isPaused).toBe(true));
    await click('Move or delete page 2');
    await click('Move earlier');
    await click('Done');

    await eventually(() => expect(completed).toHaveBeenCalledOnce());
    const { pages } = completed.mock.calls[0][0];
    expect(pages.map(({ info }) => info.id)).toEqual([second.id, first.id]);
    expect(pages[0].image.type).toBe('image/jpeg');
    expect(scanner.snapshot.status).toBe('idle');
    // Memory is freed, and the next person starts fresh.
    expect(scanner.snapshot.pages).toEqual([]);
    await findButton('Start camera');
  });

  it('loads what finds pages once it can be seen, unless told not to', async () => {
    const create = (): SimulatedScanner =>
      createSimulatedScanner({ isPlaying: false, delay: 0, loadingTime: 0 });
    const patient = create();
    await mount('stillscan-scanner', { scanner: patient, preload: 'none' });
    const eager = create();
    const element = await mount('stillscan-scanner', { scanner: eager });
    await eventually(() =>
      expect(eager.snapshot.pageFinding.status).toBe('ready'),
    );
    expect(patient.snapshot.pageFinding.status).toBe('not-loaded');

    const hidden = create();
    element.style.display = 'none';
    await new Promise((resolve) => setTimeout(resolve, 100));
    element.scanner = hidden;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(hidden.snapshot.pageFinding.status).toBe('not-loaded');
    element.style.display = '';
    await eventually(() =>
      expect(hidden.snapshot.pageFinding.status).toBe('ready'),
    );
  });

  it('tells the app when pages cannot be found, and the person in the viewfinder only', async () => {
    const scanner = createSimulatedScanner({
      isPlaying: false,
      delay: 0,
      loadingTime: 0,
    });
    scanner.failNext('preload', 'model-load-failed');
    const element = await mount('stillscan-scanner', {
      scanner,
      preload: 'none',
    });
    const failed = vi.fn<(detail: ErrorDetail) => void>();
    element.addEventListener('stillscan-error', ({ detail }) => failed(detail));
    await click('Start camera');
    await findText('The page cannot be found automatically');
    await eventually(() => expect(failed).toHaveBeenCalledOnce());
    expect(visibleText()).not.toContain('Finding pages is not available');
  });

  it('keeps the pages when the app prevents the default', async () => {
    const scanner = createStillScanner();
    const element = await mount('stillscan-scanner', { scanner });
    const completed = vi.fn((event: Event) => event.preventDefault());
    element.addEventListener('stillscan-complete', completed);
    await openCamera(scanner);
    await scanPage();
    await click('Finish, 1 page');
    await click('Done');
    await eventually(() => expect(completed).toHaveBeenCalledOnce());
    expect(scanner.snapshot.pages).toHaveLength(1);
    await findText('1 page');
  });

  it('reviews a page that was captured automatically', async () => {
    const scanner = createStillScanner();
    await mount('stillscan-scanner', { scanner });
    await openCamera(scanner);
    // The SDK captures by itself; the element only sees the new page.
    await scanner.capture();
    await findButton('Keep page');
    // Nothing may be captured while somebody looks at the page.
    expect(scanner.snapshot).toMatchObject({
      status: 'running',
      isPaused: true,
    });
    await click('Keep page');
    await eventually(() => expect(scanner.snapshot.isPaused).toBe(false));
  });

  it.each(['by hand', 'automatically'])(
    'puts a page retaken %s in the place of the old one',
    async (way) => {
      const scanner = createStillScanner();
      await mount('stillscan-scanner', { scanner });
      await openCamera(scanner);
      await scanPage();
      await scanPage();
      const [first, second] = scanner.snapshot.pages;
      await click('Finish, 2 pages');
      await click('Open page 1');
      await click('Retake');
      await eventually(() => expect(scanner.snapshot.status).toBe('running'));
      await (way === 'by hand' ? click('Take picture') : scanner.capture());
      await click('Keep page');
      await findText('2 pages');
      const ids = scanner.snapshot.pages.map(({ id }) => id);
      expect(ids).toHaveLength(2);
      expect(ids[1]).toBe(second.id);
      expect(ids).not.toContain(first.id);
    },
  );

  it('takes no picture before it has looked again after a pause', async () => {
    const scanner = createStillScanner();
    await mount('stillscan-scanner', { scanner });
    await openCamera(scanner);
    await click('Take picture');
    scanner.show({ hint: 'no-page' });
    await click('Keep page');
    const shutter = await findButton('Take picture');
    // The second tap of a double tap.
    shutter.click();
    expect(shutter.getAttribute('aria-disabled')).toBe('true');
    await eventually(() =>
      expect(shutter.getAttribute('aria-disabled')).toBe('false'),
    );
    expect(scanner.snapshot.pages).toHaveLength(1);
    shutter.click();
    await findText('No page was found');
  });

  it('suggests a retake when the page moved', async () => {
    const scanner = createStillScanner();
    await mount('stillscan-scanner', {
      scanner,
      labels: { review: { blurred: 'Vielleicht unscharf' } },
    });
    await openCamera(scanner);
    scanner.show({ quad: PAGE_IN_VIEW, isBlurred: true });
    await click('Take picture');
    await findText('Vielleicht unscharf');
    await click('Retake');
    scanner.show({ quad: PAGE_IN_VIEW });
    await click('Take picture');
    await findButton('Keep page');
    expect(visibleText()).not.toContain('Vielleicht unscharf');
  });

  describe('the picture is taken, but its page is not ready', () => {
    const takePicture = async (): Promise<{
      readonly scanner: ReturnType<typeof createSlowlyProcessingScanner>;
      readonly spoken: () => readonly string[];
    }> => {
      const scanner = createSlowlyProcessingScanner();
      const element = await mount('stillscan-scanner', { scanner });
      await openCamera(scanner);
      const roots = [
        element.shadowRoot,
        element.shadowRoot?.querySelector('stillscan-viewfinder')?.shadowRoot,
      ];
      const texts: string[] = [];
      roots.forEach((root) => {
        const region = root?.querySelector('[role=status]') as Node;
        new MutationObserver(() =>
          texts.push(region.textContent?.trim() ?? ''),
        ).observe(region, {
          characterData: true,
          childList: true,
          subtree: true,
        });
      });
      await click('Take picture');
      await findText('Picture taken. Preparing the page');
      return {
        scanner,
        spoken: () => texts.filter((text) => text.includes('Picture taken')),
      };
    };

    it('says so once, and not again when the review opens', async () => {
      const { spoken } = await takePicture();
      await findButton('Keep page');
      expect(spoken()).toEqual(['Picture taken. Preparing the page']);
    });

    it('waits for the page when the person finishes', async () => {
      const { scanner } = await takePicture();
      const element = document.querySelector('stillscan-scanner');
      const completed = vi.fn<(detail: CompleteDetail) => void>();
      element?.addEventListener('stillscan-complete', ({ detail }) =>
        completed(detail),
      );
      await click('Keep page');
      void scanner.capture();
      await eventually(() =>
        expect(scanner.snapshot.status).toBe('processing'),
      );
      await click('Finish, 1 page');
      await click('Done');
      await eventually(() => expect(completed).toHaveBeenCalledOnce());
      expect(completed.mock.calls[0][0].pages).toHaveLength(2);
    });

    it('shows the camera again with a message when it fails', async () => {
      const { scanner } = await takePicture();
      scanner.failNext('capture', 'capture-failed');
      await findText('That picture did not work');
      await findText('Hold still');
      expect(scanner.snapshot.status).toBe('running');
      await findButton('Auto');
    });
  });

  describe('a capture that is still running', () => {
    const startCapture = async (
      name: string,
    ): Promise<ReturnType<typeof createSlowScanner>> => {
      const scanner = createSlowScanner();
      await mount('stillscan-scanner', { scanner });
      await openCamera(scanner);
      await scanPage();
      if (name === 'Back') {
        await click('Finish, 1 page');
        await click('Open page 1');
        await click('Retake');
      }
      await findButton(name);
      await eventually(() => expect(scanner.snapshot.isPaused).toBe(false));
      void scanner.capture();
      return scanner;
    };

    it('adds its page to the list the person opened meanwhile', async () => {
      const scanner = await startCapture('Finish, 1 page');
      await click('Finish, 1 page');
      await findText('2 pages');
      expect(scanner.snapshot.isPaused).toBe(true);
    });

    it('is waited for when the person finishes', async () => {
      const scanner = await startCapture('Finish, 1 page');
      const completed = vi.fn<(detail: CompleteDetail) => void>();
      document
        .querySelector('stillscan-scanner')
        ?.addEventListener('stillscan-complete', ({ detail }) =>
          completed(detail),
        );
      await click('Finish, 1 page');
      await click('Done');
      await eventually(() => expect(completed).toHaveBeenCalledOnce());
      expect(completed.mock.calls[0][0].pages).toHaveLength(2);
      expect(scanner.snapshot.status).toBe('idle');
    });

    it('shows the new page when it has replaced the one under review', async () => {
      const scanner = await startCapture('Back');
      const [old] = scanner.snapshot.pages;
      await click('Back');
      await eventually(() =>
        expect(scanner.snapshot.pages[0].id).not.toBe(old.id),
      );
      await findButton('Keep page');
      expect(scanner.snapshot.pages).toHaveLength(1);
    });
  });

  it('asks before it discards pages', async () => {
    const scanner = createStillScanner();
    const element = await mount('stillscan-scanner', { scanner });
    const cancelled = vi.fn();
    element.addEventListener('stillscan-cancel', cancelled);
    await openCamera(scanner);
    await scanPage();
    await click('Finish, 1 page');
    await click('Cancel');
    await findText('Discard 1 page?');
    expect(cancelled).not.toHaveBeenCalled();
    await click('Discard');
    expect(cancelled).toHaveBeenCalledOnce();
    expect(scanner.snapshot.pages).toEqual([]);
  });

  it('applies another look and other corners', async () => {
    const scanner = createStillScanner();
    const element = await mount('stillscan-scanner', { scanner });
    await openCamera(scanner);
    await click('Take picture');
    await findButton('Corners');
    const radio = element.shadowRoot
      ?.querySelector('stillscan-review')
      ?.shadowRoot?.querySelectorAll('input')[2];
    radio?.click();
    await eventually(() =>
      expect(scanner.snapshot.pages[0].enhancement).toEqual({ preset: 'grey' }),
    );
    const before = scanner.snapshot.pages[0].quad;
    await click('Corners');
    const corner = await findButton('Top left corner');
    corner.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await click('Apply');
    await findButton('Keep page');
    const after = scanner.snapshot.pages[0].quad;
    expect(after.topLeft.x).toBeGreaterThan(before.topLeft.x);
    expect(after.bottomRight).toEqual(before.bottomRight);
  });

  it('stops the camera when it leaves the page', async () => {
    const scanner = createStillScanner();
    const element = await mount('stillscan-scanner', { scanner });
    await openCamera(scanner);
    element.remove();
    expect(scanner.snapshot.status).toBe('idle');
  });

  describe('photos', () => {
    const choose = (element: HTMLElement, files: readonly Blob[]): void => {
      const transfer = new DataTransfer();
      files.forEach((file, i) =>
        transfer.items.add(new File([file], `${i}.png`, { type: file.type })),
      );
      const input = element.shadowRoot?.querySelector<HTMLInputElement>(
        'input[type=file]',
      ) as HTMLInputElement;
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
    };

    const photo = (): Promise<Blob> =>
      new Promise((resolve) => {
        const canvas = document.createElement('canvas');
        canvas.toBlob((blob) => resolve(blob as Blob));
      });

    it('works without the camera and says when no page was found', async () => {
      const scanner = createStillScanner();
      const element = await mount('stillscan-scanner', { scanner });
      choose(element, [await photo()]);
      await findText('No page was found');
      await click('Keep page');
      await findText('1 page');
      expect(scanner.snapshot.status).toBe('idle');
    });

    it('keeps the good photos when one cannot be read', async () => {
      const scanner = createStillScanner();
      const element = await mount('stillscan-scanner', { scanner });
      choose(element, [
        await photo(),
        new Blob(['no picture'], { type: 'image/png' }),
        await photo(),
      ]);
      await findText('2 pages');
      await findText('This photo cannot be opened');
    });
  });

  describe('errors', () => {
    it('shows a way out when the camera is blocked, and recovers', async () => {
      const scanner = createStillScanner();
      const element = await mount('stillscan-scanner', { scanner });
      const failed = vi.fn<(detail: ErrorDetail) => void>();
      element.addEventListener('stillscan-error', ({ detail }) =>
        failed(detail),
      );
      scanner.failNext('start', 'permission-denied');
      await click('Start camera');
      await findText('The camera is blocked');
      expect(failed).toHaveBeenCalledOnce();
      expect(queryButton('Choose photos')).toBeDefined();
      await click('Try again');
      await eventually(() => expect(scanner.snapshot.status).toBe('running'));
      await findButton('Take picture');
    });

    it('says how many pixels a weak camera gave', async () => {
      const scanner = createStillScanner();
      await mount('stillscan-scanner', { scanner });
      const error: ScannerError = {
        code: 'resolution-too-low',
        granted: { width: 1280, height: 720 },
      };
      scanner.failNext('start', error);
      await click('Start camera');
      await findText('1280\u00a0×\u00a0720');
    });

    it('offers no second try where it cannot help', async () => {
      const scanner = createStillScanner();
      await mount('stillscan-scanner', { scanner });
      scanner.failNext('start', 'camera-unsupported');
      await click('Start camera');
      await findButton('Choose photos');
      await findText('No camera in this browser');
      expect(queryButton('Try again')).toBeUndefined();
    });

    it('leads to the pages when the camera ends', async () => {
      const scanner = createStillScanner();
      await mount('stillscan-scanner', { scanner });
      await openCamera(scanner);
      await scanPage();
      await findButton('Take picture');
      scanner.endCamera();
      await findText('The camera stopped');
      await click('1 page');
      await findButton('Done');
    });

    it('stays in the camera when only the capture failed', async () => {
      const scanner = createStillScanner();
      const element = await mount('stillscan-scanner', { scanner });
      const failed = vi.fn();
      element.addEventListener('stillscan-error', failed);
      await openCamera(scanner);
      scanner.failNext('capture', 'capture-failed');
      await click('Take picture');
      await findText('That picture did not work');
      expect(failed).toHaveBeenCalledOnce();
      await click('Close message');
      await eventually(() =>
        expect(visibleText()).not.toContain('That picture did not work'),
      );
    });
  });

  describe('focus', () => {
    it('follows the person from step to step', async () => {
      const scanner = createStillScanner();
      await mount('stillscan-scanner', { scanner });
      await openCamera(scanner);
      await eventually(() =>
        expect(focused()?.getAttribute('aria-label')).toBe('Take picture'),
      );
      await click('Take picture');
      await eventually(() =>
        expect(focused()?.textContent?.trim()).toBe('Check page 1'),
      );
    });

    it('is not taken from the rest of the app', async () => {
      const scanner = createStillScanner();
      await mount('stillscan-scanner', { scanner });
      const field = document.createElement('input');
      document.body.append(field);
      await openCamera(scanner);
      field.focus();
      await scanner.capture();
      await findButton('Keep page');
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(document.activeElement).toBe(field);
    });
  });
});
