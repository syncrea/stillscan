/** Everything large behind the page that collects photos. It is only loaded for the camera. */
import '@syncrea/stillscan-ui';
import {
  createScanner,
  type PageInfo,
  type Scanner,
  type Size,
} from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';

import { PHOTO_LONG_SIDE } from '../lib/photo-set';

/** With the version of its package: the one in the definition stays the same. */
export const describeModel = (version: string): string =>
  `${pageDetector().name} ${version}`;

/** Long enough to place corners exactly, small enough for the memory of an old phone. */
const GRAB_LONG_SIDE = 2048;

/**
 * The camera as every app gets it, so that the photos show what the detector
 * sees there. Only the shutter waits for no better frame: the photo is of
 * that moment.
 */
export const openScanner = (): Scanner =>
  createScanner({
    model: pageDetector(),
    capture: { timeLimit: 0, noisyTimeLimit: 0 },
  });

/**
 * All that the camera shows right now. A page of the scanner is no use here:
 * of its picture only the page and a small margin are kept, and the detector
 * has to be tried on what lies around the page as well.
 */
export const grabPicture = (video: HTMLVideoElement): Promise<Blob | null> => {
  const canvas = document.createElement('canvas');
  const { videoWidth, videoHeight } = video;
  const scale = Math.min(
    1,
    GRAB_LONG_SIDE / Math.max(videoWidth, videoHeight, 1),
  );
  canvas.width = Math.round(videoWidth * scale);
  canvas.height = Math.round(videoHeight * scale);
  canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
};

export interface SmallPhoto {
  readonly size: Size;
  /** As a `data:` address. */
  readonly picture: string;
}

const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** An imported picture, before straightening, made small. `undefined` when it cannot be written. */
export const makeSmallPhoto = async (
  scanner: Scanner,
  { id }: PageInfo,
): Promise<SmallPhoto | undefined> => {
  const file = await scanner.exportSource(id, {
    maxLongSide: PHOTO_LONG_SIDE,
    quality: 0.85,
  });
  if (!file.success) {
    return undefined;
  }
  try {
    const bitmap = await createImageBitmap(file.value);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return { size, picture: await toDataUrl(file.value) };
  } catch {
    return undefined;
  }
};
