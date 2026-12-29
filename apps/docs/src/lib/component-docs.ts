import type {
  STILLSCAN_ELEMENTS,
  StillscanEventMap,
} from '@syncrea/stillscan-ui/elements';

/** A name and what it is for. */
export type Described = Readonly<Record<string, string>>;

export interface ElementDocs {
  readonly description: string;
  readonly properties: Described;
  readonly methods: Described;
  readonly slots: Described;
  readonly parts: Described;
}

/** What every element has. */
export const SHARED_PROPERTIES: Described = {
  scanner: 'The scanner. Your app creates it and disposes of it.',
  labels: 'Your own words, whole or in part.',
  theme:
    '`light` or `dark`, also as an attribute. Without it, the element follows the system.',
};

/** The type makes sure that no element is missing; a test compares the parts with the source. */
export const ELEMENT_DOCS: Readonly<
  Record<keyof typeof STILLSCAN_ELEMENTS, ElementDocs>
> = {
  'stillscan-scanner': {
    description:
      'The complete flow: camera, hints, capture, corner correction, looks and pages.',
    properties: {
      exportOptions: 'Format, quality and size of the finished files.',
      isAutoStarted:
        'Skips the start screen. Also as the attribute `autostart`.',
      preload:
        '`auto` loads the model as soon as the element can be seen, `none` waits for the camera. Also as an attribute.',
    },
    methods: {
      'start()': 'Opens the camera.',
      'reset()': 'Goes back to the start and clears the pages.',
    },
    slots: {},
    parts: {
      start: 'The start screen.',
      message: 'The error screen and the question before discarding.',
      notice: 'A message over the current screen.',
      viewfinder: 'The `<stillscan-viewfinder>`.',
      review: 'The `<stillscan-review>`.',
      'corner-editor': 'The `<stillscan-corner-editor>`.',
      pages: 'The `<stillscan-pages>`.',
    },
  },
  'stillscan-viewfinder': {
    description:
      'The live picture with outline, hint and shutter. It freezes once a picture is taken, until the page is ready.',
    properties: {
      isPaused:
        'Keeps the camera on but captures nothing. Also as the attribute `paused`.',
      replacePageId: 'The next capture replaces this page.',
    },
    methods: { 'start(deviceId?)': 'Opens the camera, or the given one.' },
    slots: { start: 'Left of the shutter.', end: 'Right of the shutter.' },
    parts: {
      video: 'The live picture.',
      hint: 'The hint.',
      bar: 'The bar with the shutter.',
      shutter: 'The shutter.',
      tool: 'The buttons over the picture: auto, light, camera.',
    },
  },
  'stillscan-corner-editor': {
    description: 'The photo with four corners to move.',
    properties: {
      pageId: 'The page to correct. Also as the attribute `page-id`.',
    },
    methods: {},
    slots: {},
    parts: {
      stage: 'The area with the photo.',
      handle: 'A corner.',
      magnifier: 'The magnifier.',
      apply: 'The main button.',
    },
  },
  'stillscan-review': {
    description:
      'One finished page: choose its look, rotate it, retake it or correct its corners.',
    properties: {
      pageId: 'The page to show. Also as the attribute `page-id`.',
    },
    methods: {},
    slots: {},
    parts: {
      rotate: 'The button that rotates the page.',
      image: 'The page.',
      looks: 'The choice of looks.',
      keep: 'The main button.',
    },
  },
  'stillscan-pages': {
    description: 'All pages, to sort, delete and add.',
    properties: {},
    methods: {},
    slots: {},
    parts: {
      page: 'A page with its caption.',
      image: 'The picture of a page.',
      menu: 'The open menu of a page.',
      add: 'The tile that adds a page.',
      done: 'The main button.',
    },
  },
};

export interface EventDocs {
  readonly description: string;
  /** The type of `event.detail`. Left out when there is none. */
  readonly detail?: string;
  /** Element names without `stillscan-`. */
  readonly sentBy: readonly string[];
}

const PAGE_DETAIL = '{ pageId }';

/** The type makes sure that no event is missing; a test compares the senders with the source. */
export const EVENT_DOCS: Readonly<Record<keyof StillscanEventMap, EventDocs>> =
  {
    'stillscan-complete': {
      description:
        'The person is done. The pages are cleared afterwards, unless you call `preventDefault()`.',
      detail: '{ pages: { image, info }[] }',
      sentBy: ['scanner'],
    },
    'stillscan-cancel': {
      description:
        'The person leaves. `<stillscan-scanner>` asks before it discards pages.',
      sentBy: ['scanner', 'pages'],
    },
    'stillscan-error': {
      description:
        'Something failed. `<stillscan-scanner>` also shows it, so this is for your log.',
      detail: '{ error }',
      sentBy: ['scanner', 'viewfinder', 'corner-editor', 'review', 'pages'],
    },
    'stillscan-keep': {
      description: 'The page is fine.',
      detail: PAGE_DETAIL,
      sentBy: ['review'],
    },
    'stillscan-retake': {
      description: 'Take this page again.',
      detail: PAGE_DETAIL,
      sentBy: ['review'],
    },
    'stillscan-edit-corners': {
      description: 'Open the corner editor.',
      detail: PAGE_DETAIL,
      sentBy: ['review'],
    },
    'stillscan-corners-applied': {
      description: 'The page was straightened with the new corners.',
      detail: PAGE_DETAIL,
      sentBy: ['corner-editor'],
    },
    'stillscan-back': {
      description: 'Leave without a change.',
      sentBy: ['corner-editor'],
    },
    'stillscan-open-page': {
      description: 'Look at this page again.',
      detail: PAGE_DETAIL,
      sentBy: ['pages'],
    },
    'stillscan-add-page': {
      description: 'Scan another page.',
      sentBy: ['pages'],
    },
    'stillscan-done': {
      description: 'All pages are there.',
      sentBy: ['pages'],
    },
  };
