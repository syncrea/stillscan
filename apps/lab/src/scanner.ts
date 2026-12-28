/** The complete scanner element on the real SDK, the way an app would use it, with technical facts afterwards. */
import {
  createScanner,
  type ScannerDiagnostic,
  type ScannerSnapshot,
  type Size,
} from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';
import '@syncrea/stillscan-ui';
import type { ScannedPage } from '@syncrea/stillscan-ui';
import {
  EXPOSURE_NAMES,
  exposureOptions,
  setUpExposureChoice,
} from './exposure-choice';
import { MODEL_NAMES, ownModel, setUpModelChoice } from './model-choice';
import {
  copyText,
  describeDevice,
  element,
  heapMegabytes,
  sendReport,
} from './page';
import { formatPageFacts, lookOf, pageFacts, type Facts } from './page-facts';
import {
  describeExposure,
  formatScanReport,
  type ScanLog,
} from './scan-report';

const MAX_DETECTIONS = 2000;

const view = document.querySelector('stillscan-scanner');
const main = document.querySelector('main');
if (!view || !main) {
  throw new Error('scanner.html is incomplete');
}
const title = element('title');
const problem = element('problem');
const list = element('pages');
const saved = element('saved');
const output = element<HTMLTextAreaElement>('output');

const choice = await setUpModelChoice(
  element<HTMLSelectElement>('model'),
  element('model-note'),
);

const exposureChoice = setUpExposureChoice(
  element<HTMLSelectElement>('exposure'),
);

type Detection = Extract<ScannerDiagnostic, { readonly type: 'detection' }>;

/** Apart, because there are thousands and only the latest matter. */
let detections: readonly Detection[] = [];
let others: readonly ScannerDiagnostic[] = [];
let log: Omit<ScanLog, 'diagnostics'> = {
  device: describeDevice(),
  model: MODEL_NAMES[choice],
  exposureLimit: EXPOSURE_NAMES[exposureChoice],
  requested: '4x3',
  errors: [],
};
let facts: readonly Facts[] = [];
let urls: readonly string[] = [];

const reportText = (): string =>
  [
    ...(facts.length > 0 ? [formatPageFacts(facts)] : []),
    formatScanReport({
      ...log,
      heapMegabytes: heapMegabytes(),
      diagnostics: [...detections, ...others],
    }),
  ].join('\n\n');

const addError = (text: string): void => {
  const time = new Date().toLocaleTimeString();
  log = { ...log, errors: [...log.errors, `${time} ${text}`].slice(-30) };
};

const save = async (): Promise<void> => {
  output.value = reportText();
  saved.textContent = 'Saving ...';
  const { granted, requested, model } = log;
  saved.textContent = await sendReport({
    page: 'scanner',
    model,
    resolution: requested,
    granted: granted && `${granted.width}x${granted.height}`,
    text: output.value,
    pages: facts,
    log: { ...log, diagnostics: others },
  });
};

// --- what happens while scanning ---------------------------------------------

const active = element('active');
/** What was chosen, and what the camera does right now. Small, over the live picture. */
const showActive = (exposure: string): void => {
  active.textContent = `${MODEL_NAMES[choice]} · limit ${EXPOSURE_NAMES[exposureChoice]} · now ${exposure}`;
};
showActive('automatic');

const scanner = createScanner({
  model: choice === 'own' ? ownModel() : docaligner(),
  camera: exposureOptions(exposureChoice),
  onDiagnostic: (diagnostic) => {
    if (diagnostic.type === 'exposure') {
      showActive(describeExposure(diagnostic));
    } else if (diagnostic.type === 'exposure-given-up') {
      showActive(`automatic, ${diagnostic.reason}`);
    }
    if (diagnostic.type === 'detection') {
      detections = [...detections, diagnostic].slice(-MAX_DETECTIONS);
    } else {
      others = [...others, diagnostic];
    }
    if (diagnostic.type === 'capture') {
      // Now, because people close the page without tapping Done.
      void save();
    }
  },
});

/** The camera's picture at the moment a page came in. */
const grantedSizes = new Map<string, Size>();
let startedAt: number | undefined;

const follow = ({ status, camera, outline, pages }: ScannerSnapshot): void => {
  if (status === 'starting') {
    startedAt ??= performance.now();
  } else if (startedAt !== undefined && status !== 'idle') {
    const { firstPicture, firstOutline } = log;
    const elapsed = performance.now() - startedAt;
    log = {
      ...log,
      firstPicture: firstPicture ?? elapsed,
      ...(outline && { firstOutline: firstOutline ?? elapsed }),
    };
  }
  if (camera) {
    log = { ...log, granted: camera.size };
    pages
      .filter(({ id }) => !grantedSizes.has(id))
      .forEach(({ id }) => grantedSizes.set(id, camera.size));
  }
};
scanner.subscribe(follow);

/** The switch covers nothing while people scan, and cannot throw their pages away. */
const showSwitch = (): void => {
  const { status, pages } = scanner.snapshot;
  document.body.classList.toggle(
    'has-switch',
    !main.hidden || (status === 'idle' && pages.length === 0),
  );
};
scanner.subscribe(showSwitch);
showSwitch();

// --- what is left afterwards -------------------------------------------------

const create = <TName extends keyof HTMLElementTagNameMap>(
  name: TName,
  properties: Partial<HTMLElementTagNameMap[TName]>,
  ...children: readonly Node[]
): HTMLElementTagNameMap[TName] => {
  const created = Object.assign(document.createElement(name), properties);
  created.append(...children);
  return created;
};

const showPage = (
  { image, info }: ScannedPage,
  pageFactsOf: Facts,
  url: string,
  i: number,
): HTMLElement => {
  const { width, height } = info.size;
  const megabytes = (image.size / 1e6).toFixed(1);
  const extension = image.type.replace('image/', '').replace('jpeg', 'jpg');
  return create(
    'li',
    {},
    create('h2', {
      textContent: `Page ${i + 1}: ${width} x ${height}, ${megabytes} MB`,
    }),
    create('img', { src: url, alt: `Scanned page ${i + 1}` }),
    create('a', {
      className: 'button',
      href: url,
      download: `stillscan-page-${i + 1}-${lookOf(info)}.${extension}`,
      textContent: `Download page ${i + 1}`,
    }),
    create(
      'details',
      {},
      create('summary', { textContent: 'Technical facts' }),
      create(
        'dl',
        {},
        ...Object.entries(pageFactsOf).flatMap(([name, value]) => [
          create('dt', { textContent: name }),
          create('dd', { textContent: value }),
        ]),
      ),
    ),
  );
};

const leaveScanner = (text: string): void => {
  title.textContent = text;
  problem.textContent = '';
  saved.textContent = '';
  output.value = reportText();
  view.hidden = true;
  main.hidden = false;
  showSwitch();
  scrollTo(0, 0);
  title.focus();
};

const forgetPages = (): void => {
  urls.forEach((url) => URL.revokeObjectURL(url));
  urls = [];
  facts = [];
  list.replaceChildren();
};

view.addEventListener('stillscan-complete', ({ detail: { pages } }) => {
  forgetPages();
  facts = pages.map(({ image, info }) =>
    pageFacts(
      { info, granted: grantedSizes.get(info.id), byteSize: image.size },
      others,
    ),
  );
  urls = pages.map(({ image }) => URL.createObjectURL(image));
  list.append(...pages.map((page, i) => showPage(page, facts[i], urls[i], i)));
  leaveScanner(pages.length === 1 ? '1 page' : `${pages.length} pages`);
  void save();
});

view.addEventListener('stillscan-cancel', () => {
  forgetPages();
  leaveScanner('Nothing scanned');
  void save();
});

view.addEventListener('stillscan-error', ({ detail: { error } }) => {
  const granted =
    'granted' in error
      ? `, granted ${error.granted.width} x ${error.granted.height}`
      : '';
  addError(
    [`${error.code}${granted}`, error.detail].filter(Boolean).join(': '),
  );
});

element('again').addEventListener('click', () => {
  forgetPages();
  main.hidden = true;
  view.hidden = false;
  showSwitch();
  void view.start();
});
element('save').addEventListener('click', () => void save());
element('copy').addEventListener('click', async () => {
  saved.textContent = await copyText(output);
});

// What nobody caught must not stay in a console that a phone does not have.
const showUnexpected = (text: string): void => {
  addError(`Unexpected: ${text}`);
  problem.textContent = `Unexpected: ${text}`;
};
window.addEventListener('error', ({ message }) => showUnexpected(message));
window.addEventListener('unhandledrejection', ({ reason }) =>
  showUnexpected(String(reason)),
);

view.scanner = scanner;
