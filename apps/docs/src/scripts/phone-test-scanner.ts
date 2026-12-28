/** Everything large behind the phone test. It is only loaded after the start. */
import '@syncrea/stillscan-ui';
import {
  createScanner,
  type PageInfo,
  type Result,
  type Scanner,
  type ScannerOptions,
  type Size,
} from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';

import type { StepPictures } from '../lib/phone-test-file';

type Listener = Pick<ScannerOptions, 'onDiagnostic'>;

/** Long enough for a slow phone to try about eight frames, short enough to hold still. */
const HOLD = 4000;

/** How long the page has to be in view before the frames for merging are taken, so that people can read "hold still". */
const SETTLE = 1200;

/** Longest side of the whole page in the file, in pixels: about 140 dpi on A4, so normal print can be read. */
const WHOLE_LONG_SIDE = 1600;

/** The part at full size, in pixels: enough for a few lines of print. */
const DETAIL: Size = { width: 1000, height: 750 };

export const describeModel = (): string => {
  const { name, version } = pageDetector();
  return `${name} ${version}`;
};

/** The scanner as every app gets it. */
export const openScanner = (listener: Listener): Scanner =>
  createScanner({ model: pageDetector(), ...listener });

/** Merges in any light, because no picture is ever clean enough for it. */
export const openMergingScanner = (listener: Listener): Scanner =>
  createScanner({
    model: pageDetector(),
    isAutoCaptureEnabled: false,
    capture: { noiseTarget: 0, timeLimit: HOLD, noisyTimeLimit: HOLD },
    ...listener,
  });

/** Resolves once a page has been in view for a moment, or when the scanner stops. */
const pageInView = (scanner: Scanner): Promise<void> =>
  new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const look = (): void => {
      const { outline, status } = scanner.snapshot;
      if (status === 'idle') {
        finish();
      } else if (!outline) {
        clearTimeout(timer);
        timer = undefined;
      } else {
        timer ??= setTimeout(finish, SETTLE);
      }
    };
    const unsubscribe = scanner.subscribe(look);
    look();
  });

/** Waits for a page and merges what the camera shows for four seconds. */
export const takeMerged = async (
  scanner: Scanner,
  onHold: () => void,
): Promise<Result<PageInfo>> => {
  await pageInView(scanner);
  if (scanner.snapshot.status === 'running') {
    onHold();
  }
  return scanner.capture();
};

const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Where on the page the most is printed, as shares of what is left beside the part. */
const findPrint = (
  page: ImageBitmap,
  part: Size,
): { readonly x: number; readonly y: number } => {
  const scale = 200 / page.width;
  const canvas = document.createElement('canvas');
  canvas.width = 200;
  canvas.height = Math.max(1, Math.round(page.height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    return { x: 0, y: 0 };
  }
  context.drawImage(page, 0, 0, canvas.width, canvas.height);
  const width = Math.max(2, Math.floor(part.width * scale));
  const height = Math.max(1, Math.floor(part.height * scale));
  const edges = (x: number, y: number): number => {
    const { data } = context.getImageData(x, y, width, height);
    let sum = 0;
    for (let at = 4; at < data.length; at += 4) {
      sum += Math.abs(data[at + 1] - data[at - 3]);
    }
    return sum;
  };
  const places = [0, 0.25, 0.5, 0.75, 1].flatMap((y) =>
    [0, 0.5, 1].map((x) => ({ x, y })),
  );
  return places
    .map((place) => ({
      place,
      print: edges(
        Math.floor(place.x * Math.max(0, canvas.width - width)),
        Math.floor(place.y * Math.max(0, canvas.height - height)),
      ),
    }))
    .reduce((best, next) => (next.print > best.print ? next : best)).place;
};

const cutDetail = async (file: Blob): Promise<string> => {
  const page = await createImageBitmap(file);
  const part = {
    width: Math.min(DETAIL.width, page.width),
    height: Math.min(DETAIL.height, page.height),
  };
  const { x, y } = findPrint(page, part);
  const canvas = document.createElement('canvas');
  canvas.width = part.width;
  canvas.height = part.height;
  canvas
    .getContext('2d')
    ?.drawImage(
      page,
      -Math.round(x * (page.width - part.width)),
      -Math.round(y * (page.height - part.height)),
    );
  page.close();
  return canvas.toDataURL('image/jpeg', 0.9);
};

export interface PagePictures extends Omit<StepPictures, 'step'> {
  /** Of the page as an app would get it. */
  readonly byteSize: number;
}

/** The two pictures of a page: to look at now, and for the file if the person wants that. */
export const makePictures = async (
  scanner: Scanner,
  pageId: string,
): Promise<Result<PagePictures>> => {
  const file = await scanner.exportPage(pageId);
  if (!file.success) {
    return file;
  }
  const small = await scanner.exportPage(pageId, {
    maxLongSide: WHOLE_LONG_SIDE,
    quality: 0.8,
  });
  if (!small.success) {
    return small;
  }
  return {
    success: true,
    value: {
      whole: await toDataUrl(small.value),
      detail: await cutDetail(file.value),
      byteSize: file.value.size,
    },
  };
};
