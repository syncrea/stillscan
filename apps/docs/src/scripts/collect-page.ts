/** Collects photos with the corners of the page: scan, correct, confirm, next. Nothing is sent. */
import type {
  ErrorCode,
  PageInfo,
  Quad,
  Scanner,
  ScannerSnapshot,
} from '@syncrea/stillscan';

import { formatBytes } from '../lib/format';
import { findPhoneKind } from '../lib/phone';
import {
  buildPhotoSetFile,
  countPhotos,
  isWholePicture,
  outlinePoints,
  photoSetFileName,
  scaleCorners,
  type CollectedPhoto,
  type PhotoPhone,
} from '../lib/photo-set';
import type { SmallPhoto } from './collect-scanner';
import { find } from './find';
import { downloadFile, saveHint } from './hand-over';
import { canShare, findVideo, readPhone } from './phone-facts';
import {
  deleteAllPhotos,
  deletePhoto,
  loadPhotos,
  savePhoto,
} from './photo-store';

type Tools = typeof import('./collect-scanner');
type ScreenName = 'start' | 'photos';

const MODEL_KEY = 'stillscan-photos-phone';

const PROBLEMS: Readonly<Partial<Record<ErrorCode, string>>> = {
  'permission-denied':
    'The camera is blocked. Allow it for this page in the settings of your browser, then try again.',
  'camera-not-found': 'No camera was found.',
  'camera-unsupported': 'This browser cannot open the camera.',
  'camera-in-use':
    'Another app uses the camera. Close that app, then try again.',
  'camera-ended': 'The camera stopped. Open it again to go on.',
  'resolution-too-low': 'The picture of this camera is too small.',
  'graphics-unavailable': 'This browser cannot process pictures.',
};
const NOT_LOADED =
  'The scanner did not load. Check your connection, then try again.';
const FAILED = 'That did not work. Please try again.';

/** For the elements, whose other words stay as they are. */
const EDITOR_LABELS = {
  common: { back: 'Discard' },
  cornerEditor: { title: 'Check the corners', apply: 'Confirm' },
};

/** A photo nobody has confirmed yet. */
interface Review {
  readonly page: PageInfo;
  readonly takenAt: number;
  readonly small: Promise<SmallPhoto | undefined>;
}

const readTypedModel = (): string => {
  try {
    return localStorage.getItem(MODEL_KEY) ?? '';
  } catch {
    return '';
  }
};

const saveTypedModel = (model: string): void => {
  try {
    localStorage.setItem(MODEL_KEY, model);
  } catch {
    // Then it has to be typed again next time.
  }
};

export const initCollecting = (): void => {
  const root = find<HTMLElement>(document, '[data-collect]');
  const part = <TElement extends HTMLElement = HTMLElement>(
    name: string,
  ): TElement => find<TElement>(root, `[data-${name}]`);
  const dialog = part<HTMLDialogElement>('dialog');
  const viewfinder = find<HTMLElementTagNameMap['stillscan-viewfinder']>(
    root,
    'stillscan-viewfinder',
  );
  const editor = find<HTMLElementTagNameMap['stillscan-corner-editor']>(
    root,
    'stillscan-corner-editor',
  );
  const strip = part('strip-text');
  const noPage = part<HTMLButtonElement>('no-page');
  const outcome = part('outcome');
  const shareButton = part('share');
  const saveButton = part('save');
  const deleteAllButton = part('delete-all');
  const modelField = part<HTMLInputElement>('model');
  const problems = root.querySelectorAll<HTMLElement>('[data-problem]');

  const kind = findPhoneKind(navigator.userAgent, navigator.maxTouchPoints);
  let phone: PhotoPhone = {
    isModelTyped: false,
    system: 'unknown',
    browser: 'unknown',
  };
  let photos: readonly CollectedPhoto[] = [];
  /** False once the browser refused to keep a photo. */
  let isKept = true;
  let tools: Promise<Tools> | undefined;
  let model = 'not loaded';
  let scanner: Scanner | undefined;
  let review: Review | undefined;
  /** The picture is taken, and the scanner looks for the page in it. */
  let isTaking = false;
  /** Tells one opening of the camera from the next. */
  let visit = 0;
  /** A photo is being confirmed. A second tap must not store it twice. */
  let isConfirming = false;
  /** The camera has shown a picture since the dialog was opened. */
  let hasStarted = false;

  // --- screens ----------------------------------------------------------------

  const show = (name: ScreenName): void => {
    root.querySelectorAll<HTMLElement>('[data-screen]').forEach((screen) => {
      screen.hidden = screen.dataset['screen'] !== name;
    });
    scrollTo({ top: 0, behavior: 'instant' });
    find<HTMLElement>(root, `[data-screen='${name}'] h1`).focus({
      preventScroll: true,
    });
  };

  const showProblem = (text: string): void =>
    problems.forEach((element) => {
      element.textContent = text;
      element.hidden = text === '';
    });

  // --- the file ---------------------------------------------------------------

  /** At once, because sharing has to follow the tap directly. */
  const createFile = (): File => {
    const now = new Date();
    const typed = modelField.value.trim();
    const from: PhotoPhone = {
      ...phone,
      ...(typed && !phone.model && { model: typed, isModelTyped: true }),
    };
    return new File(
      [
        buildPhotoSetFile(
          {
            createdAt: now.toISOString(),
            sdkVersion: root.dataset['sdkVersion'] ?? 'unknown',
            phone: from,
          },
          photos,
        ),
      ],
      photoSetFileName(from, now),
      { type: 'text/html' },
    );
  };

  const resetDeleteAll = (): void => {
    delete deleteAllButton.dataset['asked'];
    deleteAllButton.textContent = 'Delete all photos';
  };

  const remove = async (id: string): Promise<void> => {
    await deletePhoto(id).catch(() => undefined);
    photos = photos.filter((photo) => photo.id !== id);
    showPhotos();
  };

  const createItem = (
    { id, width, height, corners, picture }: CollectedPhoto,
    index: number,
  ): HTMLLIElement => {
    const image = Object.assign(document.createElement('img'), {
      src: picture,
      width,
      height,
      loading: 'lazy',
      alt: `Photo ${index + 1}, ${corners ? 'with a page' : 'without a page'}`,
    });
    const frame = document.createElement('div');
    frame.append(image);
    if (corners) {
      const namespace = 'http://www.w3.org/2000/svg';
      const drawing = document.createElementNS(namespace, 'svg');
      drawing.setAttribute('viewBox', `0 0 ${width} ${height}`);
      drawing.setAttribute('aria-hidden', 'true');
      const outline = document.createElementNS(namespace, 'polygon');
      outline.setAttribute('points', outlinePoints(corners));
      drawing.append(outline);
      frame.append(drawing);
    }
    const button = Object.assign(document.createElement('button'), {
      type: 'button',
      textContent: 'Delete',
    });
    button.setAttribute('aria-label', `Delete photo ${index + 1}`);
    button.addEventListener('click', () => void remove(id));
    const item = document.createElement('li');
    item.append(frame, button);
    return item;
  };

  const showPhotos = (): void => {
    if (photos.length === 0) {
      show('start');
      return;
    }
    part('count').textContent = countPhotos(photos.length);
    part('kept').textContent = isKept
      ? 'They are only in this browser. Send them within a few days: some browsers delete what a page keeps after a week.'
      : 'This browser does not keep them. Send them before you close this page.';
    part('model-field').hidden = Boolean(phone.model);
    part('previews').replaceChildren(...photos.map(createItem));
    outcome.textContent = '';
    resetDeleteAll();
    const file = createFile();
    shareButton.hidden = !canShare(file);
    part('size').textContent = `One file, ${formatBytes(file.size)}.`;
    show('photos');
  };

  // --- the camera -------------------------------------------------------------

  const countSoFar = (): string =>
    photos.length === 0 ? '' : `${countPhotos(photos.length)}. `;

  const showCamera = (text = `${countSoFar()}Show a page.`): void => {
    review = undefined;
    strip.textContent = text;
    dialog.dataset['mode'] = 'camera';
    noPage.hidden = true;
    editor.hidden = true;
    viewfinder.isPaused = false;
    viewfinder.focus({ preventScroll: true });
  };

  /**
   * Done with this photo. The scanner's own newest page stays: without it, it
   * would take the page that is still in view once more.
   */
  const settle = (): void => {
    review = undefined;
    const pages = scanner?.snapshot.pages ?? [];
    const newest = pages.findLast(({ source }) => source.type === 'camera');
    pages
      .filter((page) => page !== newest)
      .forEach(({ id }) => scanner?.removePage(id));
  };

  const showReview = (page: PageInfo, small: Review['small']): void => {
    review = { page, takenAt: Date.now(), small };
    strip.textContent = page.isDetected
      ? 'Are all four corners right? Drag them if not.'
      : 'No page was found. Drag the corners onto the page.';
    dialog.dataset['mode'] = 'review';
    noPage.hidden = false;
    viewfinder.isPaused = true;
    editor.pageId = page.id;
    editor.hidden = false;
    requestAnimationFrame(() => editor.focus({ preventScroll: true }));
  };

  /** Back to the page, for example after the last photo. */
  const closeCamera = (problem = ''): void => {
    if (!dialog.open) {
      return;
    }
    showProblem(problem);
    dialog.close();
  };
  // However it was closed: by a button, the Escape key or the back gesture.
  dialog.addEventListener('close', () => {
    visit++;
    review = undefined;
    isTaking = false;
    scanner?.stop();
    scanner?.clearPages();
    showPhotos();
  });

  const loadTools = async (): Promise<Tools> => {
    tools ??= import('./collect-scanner');
    try {
      const loaded = await tools;
      model = loaded.describeModel(root.dataset['modelVersion'] ?? 'unknown');
      return loaded;
    } catch (error) {
      // Without this, the next try would get the same failure again.
      tools = undefined;
      throw error;
    }
  };

  /** Called at the moment of the shutter. */
  const takePhoto = async (
    source: Scanner,
    { grabPicture, makeSmallPhoto }: Tools,
  ): Promise<void> => {
    const video = viewfinder.shadowRoot && findVideo(viewfinder.shadowRoot);
    if (!video) {
      return;
    }
    const current = visit;
    isTaking = true;
    const grabbing = grabPicture(video);
    strip.textContent = 'One moment.';
    viewfinder.isPaused = true;
    const picture = await grabbing;
    const result = picture && (await source.importImage(picture));
    if (current !== visit) {
      // The person has left meanwhile.
      if (result?.success) {
        source.removePage(result.value.id);
      }
      return;
    }
    isTaking = false;
    if (result?.success) {
      showReview(result.value, makeSmallPhoto(source, result.value));
    } else {
      showCamera(FAILED);
    }
  };

  const prepareScanner = async (): Promise<Scanner> => {
    const loaded = await loadTools();
    if (scanner) {
      return scanner;
    }
    const created = loaded.openScanner();
    let last: ScannerSnapshot['status'] = 'idle';
    created.subscribe(({ status }) => {
      const isTaken = status === 'processing' && last !== 'processing';
      last = status;
      if (!dialog.open || review || isTaking) {
        return;
      }
      if (isTaken) {
        void takePhoto(created, loaded);
      } else if (status === 'running') {
        hasStarted = true;
      } else if (status === 'idle' && hasStarted) {
        // Another app or the lock screen took the camera.
        closeCamera(PROBLEMS['camera-ended']);
      }
    });
    scanner = created;
    viewfinder.scanner = created;
    editor.scanner = created;
    editor.labels = EDITOR_LABELS;
    return created;
  };

  const openCamera = async (): Promise<void> => {
    showProblem('');
    hasStarted = false;
    dialog.dataset['mode'] = 'camera';
    strip.textContent = 'One moment.';
    dialog.showModal();
    const current = visit;
    let source: Scanner;
    try {
      source = await prepareScanner();
    } catch {
      if (current === visit) {
        closeCamera(NOT_LOADED);
      }
      return;
    }
    if (current === visit) {
      showCamera();
      await viewfinder.start();
    }
    if (!dialog.open) {
      // The person left while the browser was asking.
      source.stop();
    }
  };

  /** Stores the photo and goes on with the next one. Without a quad there is no page on it. */
  const confirm = async (quad?: Quad): Promise<void> => {
    if (!review || isConfirming) {
      return;
    }
    isConfirming = true;
    const { page, takenAt, small } = review;
    const made = await small;
    isConfirming = false;
    if (review?.page.id !== page.id) {
      return;
    }
    if (!made) {
      settle();
      showCamera(FAILED);
      return;
    }
    const { size, picture } = made;
    const { sourceSize } = page;
    const photo: CollectedPhoto = {
      id: crypto.randomUUID(),
      takenAt,
      ...size,
      ...(quad && { corners: scaleCorners(quad, sourceSize, size) }),
      ...(page.isDetected && {
        suggested: scaleCorners(page.quad, sourceSize, size),
      }),
      model,
      picture,
    };
    photos = [...photos, photo];
    settle();
    if (scanner?.snapshot.status === 'idle') {
      closeCamera(PROBLEMS['camera-ended']);
    } else {
      showCamera();
    }
    try {
      await savePhoto(photo);
      // Asks for more than "until the space is needed". Most browsers decide by themselves.
      void navigator.storage?.persist?.().catch(() => undefined);
    } catch {
      isKept = false;
    }
  };

  editor.addEventListener('stillscan-corners-applied', () => {
    const page = scanner?.snapshot.pages.find(
      ({ id }) => id === review?.page.id,
    );
    if (!page || !review) {
      return;
    }
    if (!review.page.isDetected && isWholePicture(page.quad, page.sourceSize)) {
      strip.textContent =
        'Drag the corners onto the page first, or tap “No page here”.';
      return;
    }
    void confirm(page.quad);
  });
  editor.addEventListener('stillscan-back', () => {
    settle();
    showCamera();
  });
  editor.addEventListener('stillscan-error', () => {
    strip.textContent = FAILED;
  });
  noPage.addEventListener('click', () => void confirm());

  viewfinder.addEventListener('stillscan-error', ({ detail }) => {
    const { code } = detail.error;
    if (scanner?.snapshot.status === 'idle' || PROBLEMS[code]) {
      closeCamera(PROBLEMS[code] ?? FAILED);
    } else if (code !== 'aborted') {
      strip.textContent = FAILED;
    }
  });
  part('done').addEventListener('click', () => closeCamera());

  // --- the page's own buttons -------------------------------------------------

  root
    .querySelectorAll('[data-open]')
    .forEach((button) =>
      button.addEventListener('click', () => void openCamera()),
    );

  modelField.value = readTypedModel();
  modelField.addEventListener('input', () => saveTypedModel(modelField.value));

  shareButton.addEventListener('click', async () => {
    try {
      await navigator.share({ files: [createFile()] });
      outcome.textContent =
        'Thank you! If the file has arrived, you can delete the photos here.';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        outcome.textContent = 'Not sent yet. You can try again.';
        return;
      }
      shareButton.hidden = true;
      outcome.textContent =
        'Sending does not work in this browser. Save the file instead.';
    }
  });

  saveButton.addEventListener('click', () => {
    downloadFile(createFile());
    outcome.textContent = saveHint(kind);
  });

  deleteAllButton.addEventListener('click', async () => {
    if (deleteAllButton.dataset['asked'] === undefined) {
      deleteAllButton.dataset['asked'] = '';
      deleteAllButton.textContent = `Really delete ${countPhotos(photos.length)}?`;
      return;
    }
    await deleteAllPhotos().catch(() => undefined);
    photos = [];
    showPhotos();
  });
  deleteAllButton.addEventListener('blur', resetDeleteAll);

  // --- start ------------------------------------------------------------------

  const restore = async (): Promise<void> => {
    phone = await readPhone().then(
      ({ model: name, isModelTyped, system, browser }) => ({
        ...(name && { model: name }),
        isModelTyped,
        system,
        browser,
      }),
      () => phone,
    );
    try {
      photos = await loadPhotos();
    } catch {
      isKept = false;
    }
    root
      .querySelectorAll<HTMLButtonElement>('[data-open]')
      .forEach((button) => {
        button.disabled = false;
      });
    if (photos.length > 0) {
      showPhotos();
    }
  };
  void restore();
};
