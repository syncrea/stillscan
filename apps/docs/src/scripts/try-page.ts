import type { Scanner } from '@syncrea/stillscan';
import type { ScannedPage } from '@syncrea/stillscan-ui';

import { formatBytes } from '../lib/format';
import { find } from './find';

type Tools = typeof import('./try-scanner');

interface Loaded extends Tools {
  readonly scanner: Scanner;
}

const NO_CAMERA_ADVICE =
  'You can still choose a photo in the scanner, or use the sample picture.';

/** Why the camera cannot work here, as far as a page can tell without asking for it. */
const findCameraProblem = async (): Promise<string | undefined> => {
  if (!isSecureContext) {
    return `This page was not opened over HTTPS, so your browser keeps the camera closed. ${NO_CAMERA_ADVICE}`;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return `This browser cannot open a camera. ${NO_CAMERA_ADVICE}`;
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.some(({ kind }) => kind === 'videoinput')
      ? undefined
      : `No camera was found on this device. ${NO_CAMERA_ADVICE}`;
  } catch {
    // Not known. The scanner says so when it is really missing.
    return undefined;
  }
};

const create = <TName extends keyof HTMLElementTagNameMap>(
  name: TName,
  properties: Partial<HTMLElementTagNameMap[TName]>,
  ...children: readonly Node[]
): HTMLElementTagNameMap[TName] => {
  const element = Object.assign(document.createElement(name), properties);
  element.append(...children);
  return element;
};

const showPage = (
  { image, info: { size } }: ScannedPage,
  url: string,
  position: number,
): HTMLElement =>
  create(
    'li',
    {},
    create('img', {
      src: url,
      alt: `Scanned page ${position}`,
      width: size.width,
      height: size.height,
    }),
    create('h3', { textContent: `Page ${position}` }),
    create('p', {
      textContent: `${size.width} × ${size.height} pixels, ${formatBytes(image.size)}`,
    }),
    create('a', {
      href: url,
      download: `stillscan-page-${position}.jpg`,
      textContent: `Download page ${position}`,
    }),
  );

/** Brings the try-it page to life. The scanner itself is loaded with the first click. */
export const initTryPage = (): void => {
  const root = find<HTMLElement>(document, '[data-try]');
  const dialog = find<HTMLDialogElement>(root, '[data-dialog]');
  const view = find<HTMLElementTagNameMap['stillscan-scanner']>(
    root,
    'stillscan-scanner',
  );
  const state = find<HTMLElement>(root, '[data-state]');
  const results = find<HTMLElement>(root, '[data-results]');
  const resultsTitle = find<HTMLElement>(root, '[data-results-title]');
  const list = find<HTMLElement>(root, '[data-pages]');
  const openButton = find<HTMLButtonElement>(root, '[data-open]');
  const sampleButton = find<HTMLButtonElement>(root, '[data-sample]');
  const samplePicture = find<HTMLImageElement>(root, 'figure img');

  let loading: Promise<Loaded> | undefined;
  let isBusy = false;
  let urls: readonly string[] = [];

  const load = async (): Promise<Loaded> => {
    const tools = await import('./try-scanner');
    const scanner = tools.makeScanner();
    view.scanner = scanner;
    return { ...tools, scanner };
  };

  /** One thing at a time. The buttons keep the focus, so they are not really disabled. */
  const run = async (
    text: string,
    work: (loaded: Loaded) => Promise<string | undefined>,
  ): Promise<void> => {
    if (isBusy) {
      return;
    }
    const setBusy = (next: boolean): void => {
      isBusy = next;
      for (const button of [openButton, sampleButton]) {
        button.setAttribute('aria-disabled', String(next));
      }
    };
    setBusy(true);
    state.textContent = text;
    try {
      loading ??= load();
      state.textContent = (await work(await loading)) ?? '';
    } catch {
      // Without this, the next click would get the same failure again.
      loading = undefined;
      state.textContent =
        'The scanner could not be loaded. Check your connection, then try again.';
    } finally {
      setBusy(false);
    }
  };

  const clear = (): void => {
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls = [];
    list.replaceChildren();
    results.hidden = true;
  };

  const show = (pages: readonly ScannedPage[], title: string): void => {
    clear();
    urls = pages.map(({ image }) => URL.createObjectURL(image));
    list.append(...pages.map((page, i) => showPage(page, urls[i], i + 1)));
    resultsTitle.textContent = title;
    results.hidden = false;
    resultsTitle.focus();
  };

  openButton.addEventListener(
    'click',
    () =>
      void run('Loading the scanner.', async ({ scanner }) => {
        dialog.showModal();
        // Closed with pages in it: go on where the person was.
        if (scanner.snapshot.pages.length > 0) {
          void view.start();
        }
        return undefined;
      }),
  );

  sampleButton.addEventListener(
    'click',
    () =>
      void run(
        'Loading the scanner and straightening the picture.',
        async ({ scanner, scanPhoto }) => {
          const photo = await (await fetch(samplePicture.src)).blob();
          const result = await scanPhoto(scanner, photo);
          if (!result.success) {
            return result.message;
          }
          show([result.page], 'The straightened sample');
          return result.remark;
        },
      ),
  );

  view.addEventListener('stillscan-complete', ({ detail: { pages } }) => {
    dialog.close();
    show(
      pages,
      pages.length === 1 ? 'Your page' : `Your ${pages.length} pages`,
    );
  });
  view.addEventListener('stillscan-cancel', () => dialog.close());

  // The Escape key must not throw pages away. "Cancel" in the scanner asks first.
  dialog.addEventListener('cancel', (event) => {
    if ((view.scanner?.snapshot.pages.length ?? 0) > 0) {
      event.preventDefault();
    }
  });
  dialog.addEventListener('close', () => {
    if ((view.scanner?.snapshot.pages.length ?? 0) > 0) {
      view.scanner?.stop();
    } else {
      view.reset();
    }
  });

  find(root, '[data-clear]').addEventListener('click', () => {
    clear();
    openButton.focus();
  });

  openButton.disabled = false;
  sampleButton.disabled = false;
  void findCameraProblem().then((problem) => {
    if (problem && !isBusy) {
      state.textContent = problem;
    }
  });
};
