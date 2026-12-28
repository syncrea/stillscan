/** Scans with the public SDK only, the way an app would, and writes down how long everything takes. */
import {
  createScanner,
  type EnhancementPreset,
  type PageInfo,
  type Result,
  type Scanner,
  type ScannerDiagnostic,
  type ScannerSnapshot,
  type Size,
} from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';
import { MODEL_NAMES, ownModel, setUpModelChoice } from './model-choice';
import {
  copyText,
  describeDevice,
  element,
  heapMegabytes,
  sendReport,
} from './page';
import { toResolution, type Resolution } from './resolution';
import { formatScanReport, type ScanLog } from './scan-report';

const IDEAL_SIZES: Readonly<Record<Resolution, Size>> = {
  '4x3': { width: 4096, height: 3072 },
  '4k': { width: 3840, height: 2160 },
  '1080p': { width: 1920, height: 1080 },
};

const video = element<HTMLVideoElement>('video');
const stage = element('stage');
const canvas = element<HTMLCanvasElement>('outline');
const errorLine = element('error');
const hintLine = element('hint');
const liveLine = element('live');
const result = element('result');
const caption = element('caption');
const image = element<HTMLImageElement>('image');
const download = element<HTMLAnchorElement>('download');
const looks = [
  ...element('looks').querySelectorAll<HTMLButtonElement>('button'),
];
const resolutionSelect = element<HTMLSelectElement>('resolution');
const cameraSelect = element<HTMLSelectElement>('camera');
const fileInput = element<HTMLInputElement>('file');
const startButton = element<HTMLButtonElement>('start');
const shutter = element<HTMLButtonElement>('shutter');
const autoButton = element<HTMLButtonElement>('auto');
const output = element<HTMLTextAreaElement>('output');
const saved = element('saved');

let scanner: Scanner | undefined;
let resolution: Resolution = '4x3';
let isAuto = true;
let shownPageId: string | undefined;

const choice = await setUpModelChoice(
  element<HTMLSelectElement>('model'),
  element('model-note'),
);
let log: ScanLog = {
  device: describeDevice(),
  model: MODEL_NAMES[choice],
  diagnostics: [],
  errors: [],
};

const showReport = (): void => {
  output.value = formatScanReport({ ...log, heapMegabytes: heapMegabytes() });
};

const showError = (text: string): void => {
  errorLine.textContent = text;
  log = {
    ...log,
    errors: [...log.errors, `${new Date().toLocaleTimeString()} ${text}`].slice(
      -30,
    ),
  };
  showReport();
};

/** Shows the code of a failure. Every one, because this page is for finding problems. */
const check = <T>(what: string, outcome: Result<T>): T | undefined => {
  if (outcome.success) {
    return outcome.value;
  }
  const { code, detail } = outcome.error;
  const granted =
    'granted' in outcome.error
      ? ` (granted ${outcome.error.granted.width} x ${outcome.error.granted.height})`
      : '';
  showError(`${what}: ${code}${granted}${detail ? `. ${detail}` : ''}`);
  return undefined;
};

/** Runs what a tap asked for. Nothing may fail silently. */
const attempt = async (
  what: string,
  work: () => Promise<void>,
): Promise<void> => {
  try {
    await work();
  } catch (error) {
    showError(
      `${what}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
  }
};

const save = async (): Promise<void> => {
  showReport();
  saved.textContent = 'Saving ...';
  const granted = log.granted && `${log.granted.width}x${log.granted.height}`;
  saved.textContent = await sendReport({
    page: 'scan',
    model: log.model,
    resolution,
    granted,
    text: output.value,
    log,
  });
};

const drawOutline = ({ outline }: ScannerSnapshot): void => {
  const context = canvas.getContext('2d');
  if (!context) {
    return;
  }
  // A canvas pixel for every pixel on the screen is enough for a line.
  const { clientWidth, clientHeight } = canvas;
  const width = Math.round(clientWidth * devicePixelRatio);
  const height = Math.round(clientHeight * devicePixelRatio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.clearRect(0, 0, width, height);
  if (!outline) {
    return;
  }
  const { quad, pictureSize } = outline;
  context.beginPath();
  for (const { x, y } of [
    quad.topLeft,
    quad.topRight,
    quad.bottomRight,
    quad.bottomLeft,
  ]) {
    context.lineTo(
      (x / pictureSize.width) * width,
      (y / pictureSize.height) * height,
    );
  }
  context.closePath();
  context.lineWidth = 4 * devicePixelRatio;
  context.lineJoin = 'round';
  context.strokeStyle = '#ff6a00';
  context.fillStyle = '#ff6a0022';
  context.fill();
  context.stroke();
};

/** Keeps the video and the outline in the shape of the camera's picture. */
const fitStage = ({ width, height }: Size): void => {
  stage.style.aspectRatio = `${width} / ${height}`;
  stage.style.width = `min(100%, ${(62 * width) / height}vh)`;
};

const percent = (share: number): string => `${Math.round(share * 100)} %`;

let shownSize: Size | undefined;
let shownFailure: ScannerSnapshot['lastFailure'];

const show = (snapshot: ScannerSnapshot): void => {
  const { status, hint, autoCapture, pictureProgress, pages, camera } =
    snapshot;
  drawOutline(snapshot);
  if (camera && camera.size !== shownSize) {
    shownSize = camera.size;
    fitStage(camera.size);
    log = { ...log, granted: camera.size };
  }
  shutter.disabled = status !== 'running';
  startButton.textContent = status === 'idle' ? 'Start' : 'Stop';
  hintLine.textContent =
    status === 'capturing'
      ? `capturing, hold still ... ${percent(pictureProgress)}`
      : status === 'processing'
        ? 'picture taken, making the page ...'
        : status === 'running'
          ? (hint ?? 'loading the model ...')
          : status;
  liveLine.textContent = `auto ${percent(autoCapture.progress)}, picture ${percent(pictureProgress)}${
    autoCapture.isWaitingForChange ? ', waiting for another page' : ''
  }, pages ${pages.length}`;
  if (snapshot.lastFailure && snapshot.lastFailure !== shownFailure) {
    check('Scanner', { success: false, error: snapshot.lastFailure });
  } else if (!snapshot.lastFailure && status !== 'idle') {
    errorLine.textContent = '';
  }
  shownFailure = snapshot.lastFailure;
  const newest = pages[pages.length - 1];
  if (newest && newest.id !== shownPageId) {
    shownPageId = newest.id;
    void attempt('Showing the page', async () => {
      await showPage(newest);
      await save();
    });
  }
};

const showPage = async (page: PageInfo): Promise<void> => {
  const file = scanner && check('Export', await scanner.exportPage(page.id));
  if (!file || page.id !== shownPageId) {
    return;
  }
  const old = image.src;
  image.src = URL.createObjectURL(file);
  if (old.startsWith('blob:')) {
    URL.revokeObjectURL(old);
  }
  const look = 'preset' in page.enhancement ? page.enhancement.preset : 'own';
  download.href = image.src;
  download.download = `stillscan-${page.id}-${look}.jpg`;
  download.textContent = `Download (${(file.size / 1e6).toFixed(1)} MB)`;
  const { source, size, proportions, isDetected } = page;
  const origin =
    source.type === 'import'
      ? 'imported'
      : source.capture.strategy === 'stacked'
        ? `${source.capture.frameCount} frames, ${source.capture.stopReason}, noise ${source.capture.noise.toFixed(4)}`
        : `sharpest frame, ${source.capture.reason}, ${source.capture.stopReason}`;
  caption.textContent = `${size.width} x ${size.height}, ${proportions.format}${
    isDetected ? '' : ', no page found'
  }, ${origin}`;
  looks.forEach((button) =>
    button.setAttribute(
      'aria-pressed',
      String(button.dataset['look'] === look),
    ),
  );
  result.hidden = false;
  showReport();
};

const addDiagnostic = (diagnostic: ScannerDiagnostic): void => {
  log = { ...log, diagnostics: [...log.diagnostics, diagnostic].slice(-2000) };
  if (diagnostic.type !== 'detection') {
    showReport();
  }
};

/** A new scanner for each start, because the resolution is an option of it. The pages of the last one go. */
const makeScanner = (): Scanner => {
  scanner?.dispose();
  resolution = toResolution(resolutionSelect.value);
  shownPageId = undefined;
  shownFailure = undefined;
  shownSize = undefined;
  const { device, model, errors } = log;
  log = { device, model, errors, diagnostics: [], requested: resolution };
  const made = createScanner({
    model: choice === 'own' ? ownModel() : docaligner(),
    camera: { idealSize: IDEAL_SIZES[resolution] },
    isAutoCaptureEnabled: isAuto,
    onDiagnostic: addDiagnostic,
  });
  made.subscribe(show);
  scanner = made;
  return made;
};

const fillCameras = async (current: Scanner): Promise<void> => {
  const cameras = await current.listCameras();
  const { deviceId } = current.snapshot.camera ?? {};
  cameraSelect.replaceChildren(
    ...cameras.map(({ deviceId: id, label }, i) => {
      const isCurrent = id === deviceId;
      return new Option(label || `Camera ${i + 1}`, id, isCurrent, isCurrent);
    }),
  );
};

const start = async (): Promise<void> => {
  errorLine.textContent = '';
  const begin = performance.now();
  const current = makeScanner();
  const deviceId = cameraSelect.value;
  const stopWaiting = current.subscribe(({ outline }) => {
    if (outline) {
      stopWaiting();
      log = { ...log, firstOutline: performance.now() - begin };
    }
  });
  const started = check(
    'Camera',
    await current.start(video, { ...(deviceId && { deviceId }) }),
  );
  if (started) {
    log = { ...log, firstPicture: performance.now() - begin };
    await fillCameras(current);
  }
  showReport();
};

startButton.addEventListener('click', () => {
  if (scanner && scanner.snapshot.status !== 'idle') {
    scanner.stop();
  } else {
    void attempt('Start', start);
  }
});

shutter.addEventListener(
  'click',
  () =>
    void attempt('Capture', async () => {
      if (scanner) {
        check('Capture', await scanner.capture());
      }
    }),
);

autoButton.addEventListener('click', () => {
  isAuto = !isAuto;
  scanner?.setAutoCapture(isAuto);
  autoButton.setAttribute('aria-pressed', String(isAuto));
  autoButton.textContent = isAuto ? 'Auto: on' : 'Auto: off';
});

cameraSelect.addEventListener('change', () => {
  if (scanner && scanner.snapshot.status !== 'idle') {
    const current = scanner;
    void attempt('Switching the camera', async () => {
      check(
        'Camera',
        await current.start(video, { deviceId: cameraSelect.value }),
      );
    });
  }
});

looks.forEach((button) =>
  button.addEventListener(
    'click',
    () =>
      void attempt('Look', async () => {
        if (scanner && shownPageId) {
          const page = check(
            'Look',
            await scanner.setEnhancement(shownPageId, {
              preset: button.dataset['look'] as EnhancementPreset,
            }),
          );
          if (page) {
            await showPage(page);
          }
        }
      }),
  ),
);

fileInput.addEventListener(
  'change',
  () =>
    void attempt('Import', async () => {
      const [file] = fileInput.files ?? [];
      if (file) {
        check('Import', await (scanner ?? makeScanner()).importImage(file));
      }
      // The same file can be chosen again.
      fileInput.value = '';
    }),
);

element('save').addEventListener('click', () => void attempt('Save', save));
element('copy').addEventListener('click', async () => {
  saved.textContent = await copyText(output);
});

// What nobody caught must not stay in a console that a phone does not have.
window.addEventListener('error', ({ message }) =>
  showError(`Unexpected: ${message}`),
);
window.addEventListener('unhandledrejection', ({ reason }) =>
  showError(`Unexpected: ${String(reason)}`),
);
showReport();
