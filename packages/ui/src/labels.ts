import type {
  EnhancementPreset,
  ErrorCode,
  HintCode,
  PageRotation,
  Quad,
  Size,
} from '@syncrea/stillscan';

/** What an error screen or notice says. */
export interface ErrorText {
  readonly title: string;
  readonly text: string;
}

/** `insecure-page` takes the place of `camera-unsupported` on pages without HTTPS. */
export type ErrorTextKey = ErrorCode | 'insecure-page';

/** Every visible and spoken text of the components. */
export interface ScannerLabels {
  /** What to do next, over the camera picture. */
  readonly hints: Readonly<Record<HintCode, string>>;
  readonly errors: Readonly<Record<ErrorTextKey, ErrorText>>;
  readonly looks: Readonly<Record<EnhancementPreset, string>>;
  readonly corners: Readonly<Record<keyof Quad, string>>;
  readonly start: {
    readonly title: string;
    readonly text: string;
    readonly startCamera: string;
    readonly choosePhotos: string;
  };
  readonly camera: {
    readonly starting: string;
    /** The camera is on, but pages cannot be found yet. */
    readonly preparing: string;
    /** Pages cannot be found, but the shutter still works. With the button `common.retry`. */
    readonly notFinding: string;
    /** Frames are still needed. */
    readonly capturing: string;
    /** The picture is taken and the phone may move, but the page is not ready yet. */
    readonly processing: string;
    /** The same while pages cannot be found yet, which takes longer. */
    readonly processingLater: string;
    /** Only spoken, when a page arrives and `processing` was not on show. */
    readonly captured: string;
    /** Instead of the `ready` hint when auto-capture is off. */
    readonly readyToTap: string;
    /** The page in view was captured already. */
    readonly nextPage: string;
    /** The same while a page is being retaken. */
    readonly retake: string;
    readonly shutter: string;
    readonly auto: string;
    readonly light: string;
    readonly chooseCamera: string;
    /** For a camera the browser gives no name. */
    readonly unnamedCamera: (position: number) => string;
    readonly photos: string;
    readonly openPages: (count: number) => string;
  };
  readonly review: {
    readonly title: (position: number) => string;
    readonly image: (position: number) => string;
    readonly notDetected: string;
    /** The page moved while its picture was taken. Without it, the English text shows. */
    readonly blurred?: string;
    readonly looks: string;
    readonly retake: string;
    readonly corners: string;
    /** Names the button with the rotation icon. Without it, the English text shows. */
    readonly rotate?: string;
    /** Only spoken, with the clockwise rotation the page has now. Without it, the English text is spoken. */
    readonly rotated?: (rotation: PageRotation) => string;
    readonly keep: string;
  };
  readonly cornerEditor: {
    readonly title: string;
    readonly help: string;
    readonly photo: string;
    readonly apply: string;
    /** Spoken after a corner moved. The position is in percent of the photo. */
    readonly position: (
      corner: string,
      fromLeft: number,
      fromTop: number,
    ) => string;
  };
  readonly pages: {
    readonly title: (count: number) => string;
    readonly page: (position: number) => string;
    readonly open: (position: number) => string;
    readonly actions: (position: number) => string;
    readonly moveEarlier: string;
    readonly moveLater: string;
    readonly remove: string;
    readonly add: string;
    readonly done: string;
    readonly moved: (position: number, count: number) => string;
    readonly removed: (count: number) => string;
  };
  readonly discard: {
    readonly title: (count: number) => string;
    readonly text: string;
    readonly confirm: string;
    readonly keep: string;
  };
  readonly common: {
    readonly cancel: string;
    readonly back: string;
    readonly retry: string;
    readonly dismiss: string;
    readonly loading: string;
    readonly importing: string;
    readonly finishing: string;
    /** Added to the `resolution-too-low` text when the granted size is known. */
    readonly grantedResolution: (size: Size) => string;
  };
}

/** Any part of {@link ScannerLabels}. What is left out stays in English. */
export type LabelOverrides = PartialLabels<ScannerLabels>;

type PartialLabels<T> = {
  readonly [K in keyof T]?: NonNullable<T[K]> extends
    string | ((...args: never[]) => string)
    ? T[K]
    : PartialLabels<T[K]>;
};

const pageCount = (count: number): string =>
  count === 1 ? '1 page' : `${count} pages`;

/** The English defaults, the only language in the package. */
export const DEFAULT_LABELS: ScannerLabels = {
  hints: {
    'no-page': 'Point the camera at a page',
    'too-dark': 'Find more light',
    'too-far': 'Move closer to the page',
    'too-tilted': 'Hold the phone flat above the page',
    'page-cut-off': 'Show the whole page',
    'hold-longer': 'Little light. Hold still a bit longer',
    'hold-still': 'Hold still',
    ready: 'Ready',
  },
  errors: {
    'permission-denied': {
      title: 'The camera is blocked',
      text: 'Allow the camera for this website in your browser settings, then try again. You can also choose a photo.',
    },
    'camera-not-found': {
      title: 'No camera found',
      text: 'Connect a camera and try again, or choose a photo of the page.',
    },
    'camera-in-use': {
      title: 'The camera is busy',
      text: 'Another app or tab is using it. Close that one, then try again.',
    },
    'camera-unsupported': {
      title: 'No camera in this browser',
      text: 'This browser cannot open the camera. Choose a photo of the page instead.',
    },
    'insecure-page': {
      title: 'The camera needs a secure page',
      text: 'Browsers only open the camera on addresses that start with https. You can still choose a photo.',
    },
    'camera-ended': {
      title: 'The camera stopped',
      text: 'Your phone switched it off, for example because of a call. Your pages are still here.',
    },
    'resolution-too-low': {
      title: 'The camera is not sharp enough',
      text: 'Small print would be hard to read. Try another camera, or choose a photo.',
    },
    'model-load-failed': {
      title: 'Finding pages is not available',
      text: 'A part of the scanner did not load. Check your connection, then try again.',
    },
    'model-invalid': {
      title: 'Finding pages is not available',
      text: 'A part of the scanner does not work here. Take the picture by hand and set the corners yourself, or choose a photo.',
    },
    'detection-failed': {
      title: 'The page was not found',
      text: 'Take the picture by hand and set the corners yourself.',
    },
    'capture-failed': {
      title: 'That picture did not work',
      text: 'Hold the phone still and try once more.',
    },
    'invalid-corners': {
      title: 'These corners do not make a page',
      text: 'Move each one to its own corner of the paper.',
    },
    'image-unreadable': {
      title: 'This photo cannot be opened',
      text: 'Choose another one, best a JPEG or PNG.',
    },
    'image-too-large': {
      title: 'This picture is too large',
      text: 'Choose a smaller one, or take the picture here.',
    },
    'export-failed': {
      title: 'The page could not be prepared',
      text: 'Try again. If it keeps failing, retake the page.',
    },
    'not-running': {
      title: 'The camera is off',
      text: 'Start it again to take a picture.',
    },
    'unknown-page': {
      title: 'This page is gone',
      text: 'It was removed. Scan it again if you need it.',
    },
    aborted: {
      title: 'That was interrupted',
      text: 'Try again.',
    },
    'worker-failed': {
      title: 'The scanner stopped',
      text: 'Try again. If it keeps failing, reload the page.',
    },
    'graphics-unavailable': {
      title: 'This device cannot process pictures',
      text: 'The browser offers no graphics support. Try another browser or device.',
    },
    'graphics-lost': {
      title: 'The scanner was interrupted',
      text: 'The phone needed its memory elsewhere. Try again.',
    },
    'out-of-memory': {
      title: 'Not enough memory',
      text: 'Close other tabs and apps, or finish with the pages you have.',
    },
  },
  looks: {
    original: 'Original',
    colour: 'Colour',
    grey: 'Grey',
    'black-white': 'B/W',
  },
  corners: {
    topLeft: 'Top left corner',
    topRight: 'Top right corner',
    bottomRight: 'Bottom right corner',
    bottomLeft: 'Bottom left corner',
  },
  start: {
    title: 'Scan a document',
    text: 'Lay the page flat, in good light. The picture is taken by itself when you hold still.',
    startCamera: 'Start camera',
    choosePhotos: 'Choose photos',
  },
  camera: {
    starting: 'Allow the camera if your browser asks',
    preparing: 'Getting ready to find pages',
    notFinding:
      'The page cannot be found automatically. The button takes the whole picture, please check it.',
    capturing: 'Keep holding still',
    processing: 'Picture taken. Preparing the page',
    processingLater: 'Picture taken. The page follows in a moment',
    captured: 'Picture taken',
    readyToTap: 'Ready. Tap the button',
    nextPage: 'Show the next page',
    retake: 'Tap the button to retake',
    shutter: 'Take picture',
    auto: 'Auto',
    light: 'Light',
    chooseCamera: 'Choose camera',
    unnamedCamera: (position) => `Camera ${position}`,
    photos: 'Photos',
    openPages: (count) => `Finish, ${pageCount(count)}`,
  },
  review: {
    title: (position) => `Check page ${position}`,
    image: (position) => `Page ${position}, straightened`,
    notDetected: 'No page was found, so this is the whole picture.',
    blurred: 'This may be blurred. If small print is hard to read, retake it.',
    looks: 'Look',
    retake: 'Retake',
    corners: 'Corners',
    rotate: 'Rotate page',
    rotated: (rotation) =>
      rotation === 0
        ? 'Page no longer rotated'
        : `Page rotated by ${rotation} degrees`,
    keep: 'Keep page',
  },
  cornerEditor: {
    title: 'Adjust corners',
    help: 'Move a corner with the arrow keys. Hold Shift for larger steps.',
    photo: 'Photo with the corners of the page',
    apply: 'Apply',
    position: (corner, fromLeft, fromTop) =>
      `${corner}: ${fromLeft}% from the left, ${fromTop}% from the top`,
  },
  pages: {
    title: pageCount,
    page: (position) => `Page ${position}`,
    open: (position) => `Open page ${position}`,
    actions: (position) => `Move or delete page ${position}`,
    moveEarlier: 'Move earlier',
    moveLater: 'Move later',
    remove: 'Delete',
    add: 'Add page',
    done: 'Done',
    moved: (position, count) => `Moved to position ${position} of ${count}`,
    removed: (count) => `Page deleted, ${pageCount(count)} left`,
  },
  discard: {
    title: (count) => `Discard ${pageCount(count)}?`,
    text: 'What you scanned will be lost.',
    confirm: 'Discard',
    keep: 'Keep the pages',
  },
  common: {
    cancel: 'Cancel',
    back: 'Back',
    retry: 'Try again',
    dismiss: 'Close message',
    loading: 'Loading',
    importing: 'Reading the photo',
    finishing: 'Preparing the pages',
    grantedResolution: ({ width, height }) =>
      `This one gives ${width}\u00a0×\u00a0${height} pixels.`,
  },
};

const isGroup = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

const merge = (defaults: unknown, overrides: unknown): unknown =>
  isGroup(defaults)
    ? isGroup(overrides)
      ? Object.fromEntries(
          Object.entries(defaults).map(([key, value]) => [
            key,
            merge(value, overrides[key]),
          ]),
        )
      : defaults
    : (overrides ?? defaults);

/** All texts, also those an app may leave out of a complete set. */
export type ResolvedLabels = ScannerLabels & {
  readonly review: Required<ScannerLabels['review']>;
};

/** The defaults with an app's own texts. */
export const resolveLabels = (overrides?: LabelOverrides): ResolvedLabels =>
  merge(DEFAULT_LABELS, overrides) as ResolvedLabels;
