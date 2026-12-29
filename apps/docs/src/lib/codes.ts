import type { ErrorCode, HintCode } from '@syncrea/stillscan';

/** What the guide says about a code. */
export interface CodeText {
  readonly meaning: string;
  /** What an app should do. */
  readonly action: string;
}

/** The type makes sure that no hint is missing. */
export const HINT_TEXTS: Readonly<Record<HintCode, CodeText>> = {
  'no-page': {
    meaning: 'No page is in view.',
    action: 'Ask the person to point the camera at a page.',
  },
  'too-dark': {
    meaning: 'The page is so dark that noise starts to eat thin strokes.',
    action: 'Ask for more light, or offer the torch.',
  },
  'too-far': {
    meaning: 'The page fills less than a fifth of the picture.',
    action: 'Ask the person to move closer.',
  },
  'too-tilted': {
    meaning: 'The camera looks at the page from more than 30 degrees aside.',
    action: 'Ask the person to hold the phone flat above the page.',
  },
  'page-cut-off': {
    meaning: 'A corner is at the edge of the picture or outside it.',
    action: 'Ask the person to show the whole page.',
  },
  'hold-longer': {
    meaning:
      'Only during a capture: a single picture has too much noise, as in dim light, so several are taken.',
    action:
      'Ask the person to keep holding still, and say that more light helps.',
  },
  'hold-still': {
    meaning: 'The page is fine, but the phone still moves.',
    action: 'Ask the person to hold still.',
  },
  ready: {
    meaning: 'Nothing is wrong.',
    action:
      'With automatic capture, say nothing or that it is about to happen. Without it, ask the person to press the button.',
  },
};

export interface ErrorGroup {
  readonly title: string;
  readonly codes: Partial<Readonly<Record<ErrorCode, CodeText>>>;
}

const CAMERA = {
  'permission-denied': {
    meaning:
      'The person or a policy refused the camera. Browsers may refuse at once the next time, without asking.',
    action:
      'Explain how to allow the camera in the browser settings, and offer to choose a photo instead.',
  },
  'camera-not-found': {
    meaning: 'There is no camera, or the chosen one is gone.',
    action: 'Offer another camera from the list, or a photo.',
  },
  'camera-in-use': {
    meaning:
      'The camera did not start or gave no picture. Mostly another app or tab is using it.',
    action: 'Ask the person to close the other app, then try again.',
  },
  'camera-unsupported': {
    meaning:
      'The page is not served over HTTPS, or the browser cannot open a camera or read its frames. Also the answer when you switch on a torch the camera does not have.',
    action:
      'Check for HTTPS during development. In production, offer a photo; trying again does not help.',
  },
  'camera-ended': {
    meaning:
      'The system took the camera away while it was running, for example for a call. The pages are still there.',
    action: 'Say so and offer to start the camera again.',
  },
  'resolution-too-low': {
    meaning:
      'The camera gives fewer pixels than your minimum. The error has the size in `granted`. The camera is released.',
    action: 'Offer another camera or a photo, or accept less in the settings.',
  },
} as const satisfies Partial<Record<ErrorCode, CodeText>>;

const DETECTION = {
  'model-load-failed': {
    meaning:
      'The model or the WASM file could not be loaded, or the model does not fit its definition.',
    action:
      'Check the two addresses first; `detail` names the one that failed. For people, offer to try again.',
  },
  'model-invalid': {
    meaning:
      'Meant for a model that does not work. Nothing returns it at the moment: such a model is reported as `model-load-failed`.',
    action: 'Handle it like `model-load-failed`, without trying again.',
  },
  'detection-failed': {
    meaning: 'Looking for the page failed in one picture.',
    action:
      'Let the person take the picture by hand and set the corners themselves.',
  },
} as const satisfies Partial<Record<ErrorCode, CodeText>>;

const PAGES = {
  'capture-failed': {
    meaning: 'There was no usable frame.',
    action: 'Ask the person to hold still and try again.',
  },
  'invalid-corners': {
    meaning:
      'The four corners cross or lie on one line. The page stays as it was.',
    action: 'Keep the corner editor open and ask for other corners.',
  },
  'image-unreadable': {
    meaning: 'The browser cannot open the chosen file as a picture.',
    action: 'Ask for another file, best a JPEG or PNG.',
  },
  'image-too-large': {
    meaning: 'The picture has more pixels than the device can process.',
    action: 'Ask for a smaller picture, or to take it with the camera.',
  },
  'export-failed': {
    meaning:
      'The browser could not write the file. It may not know the format, as with WebP. Also the answer to a rotation other than 0, 90, 180 and 270.',
    action: 'Try JPEG or PNG, or a smaller `maxLongSide`.',
  },
  'not-running': {
    meaning: 'The call needs a running camera.',
    action: 'Start the camera first.',
  },
  'unknown-page': {
    meaning: 'There is no page with this id. It was removed or replaced.',
    action: 'Draw your list from `snapshot.pages` again.',
  },
} as const satisfies Partial<Record<ErrorCode, CodeText>>;

const EVERYWHERE = {
  aborted: {
    meaning:
      'Something else came in between: a stop, a new start or `dispose()`. Not a fault.',
    action: 'Show nothing.',
  },
  'worker-failed': {
    meaning:
      'The worker did not start or broke. When it never starts, a content security policy is the usual reason.',
    action:
      'During development, check the policy. For people, offer to try again.',
  },
  'graphics-unavailable': {
    meaning: 'The browser offers no usable WebGL2.',
    action: 'Say that this device cannot scan. Trying again does not help.',
  },
  'graphics-lost': {
    meaning:
      'The system took the graphics memory away, which phones do when they need it elsewhere.',
    action: 'Offer to try again.',
  },
  'out-of-memory': {
    meaning: 'There was not enough memory for the pictures.',
    action:
      'Suggest finishing with the pages so far, or closing other tabs and apps.',
  },
} as const satisfies Partial<Record<ErrorCode, CodeText>>;

/** The type makes sure that no error is missing. */
export const ERROR_TEXTS: Readonly<Record<ErrorCode, CodeText>> = {
  ...CAMERA,
  ...DETECTION,
  ...PAGES,
  ...EVERYWHERE,
};

export const ERROR_GROUPS: readonly ErrorGroup[] = [
  { title: 'Camera', codes: CAMERA },
  { title: 'Finding the page', codes: DETECTION },
  { title: 'Pictures and pages', codes: PAGES },
  { title: 'Everywhere', codes: EVERYWHERE },
];
