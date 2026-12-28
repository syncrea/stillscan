import { createFrame, type Frame, type Rect } from '@stillscan/core';
import { frameRate, summarize, type Timing } from './report';
import {
  FULL_HD_ATTEMPTS,
  isFullHd,
  largestFourByThree,
  type Resolution,
} from './resolution';

const request = async (
  constraints: MediaTrackConstraints,
): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia({ audio: false, video: constraints });

const chooseCamera = (deviceId: string | undefined): MediaTrackConstraints =>
  deviceId
    ? { deviceId: { exact: deviceId } }
    : { facingMode: { ideal: 'environment' } };

const stop = (stream: MediaStream): void =>
  stream.getTracks().forEach((track) => track.stop());

/** Tries one set of constraints after the other. The first one that the camera can meet wins. */
const requestFirst = async (
  attempts: readonly MediaTrackConstraints[],
): Promise<MediaStream> => {
  for (const attempt of attempts) {
    try {
      return await request(attempt);
    } catch (error) {
      if (!(error instanceof Error && error.name === 'OverconstrainedError')) {
        throw error;
      }
    }
  }
  throw new Error('the camera refused this resolution, also scaled down');
};

/**
 * Opens a camera with the chosen resolution. 4K is asked for the way design D5
 * describes. The others first open the same camera like that, to learn which
 * one it is and how large its pictures get, and then open it again: a hard
 * size limit could otherwise pick another camera of the phone.
 */
export const openCamera = async (
  video: HTMLVideoElement,
  deviceId: string | undefined,
  resolution: Resolution,
): Promise<MediaStream> => {
  let stream = await request({
    ...chooseCamera(deviceId),
    width: { ideal: 3840 },
    height: { ideal: 2160 },
  });
  if (resolution !== '4k') {
    const [track] = stream.getVideoTracks();
    const { deviceId: opened } = track.getSettings();
    const { width, height } =
      'getCapabilities' in track ? track.getCapabilities() : {};
    // Phones refuse to open a camera twice.
    stop(stream);
    const attempts =
      resolution === '1080p'
        ? FULL_HD_ATTEMPTS
        : [largestFourByThree(width?.max, height?.max)];
    stream = await requestFirst(
      attempts.map((attempt) => ({
        ...attempt,
        ...chooseCamera(opened),
      })),
    );
  }
  try {
    video.srcObject = stream;
    await video.play();
    const { videoWidth, videoHeight } = video;
    if (resolution === '1080p' && !isFullHd(videoWidth, videoHeight)) {
      throw new Error(
        `asked for 1080p only, but the camera delivers ${videoWidth} x ${videoHeight}`,
      );
    }
    return stream;
  } catch (error) {
    stop(stream);
    throw error;
  }
};

/** Device ids are long, change per site and say nothing about the camera. */
const withoutIds = (values: object): unknown =>
  Object.fromEntries(
    Object.entries(values).filter(([key]) => !key.endsWith('Id')),
  );

export const describeCamera = async (
  stream: MediaStream,
  video: HTMLVideoElement,
): Promise<unknown> => {
  const [track] = stream.getVideoTracks();
  const devices = await navigator.mediaDevices.enumerateDevices();
  return {
    picture: `${video.videoWidth} x ${video.videoHeight}`,
    settings: withoutIds(track.getSettings()),
    // Firefox and older Safari versions do not have it.
    capabilities:
      'getCapabilities' in track
        ? withoutIds(track.getCapabilities())
        : 'not available',
    cameras: devices
      .filter(({ kind }) => kind === 'videoinput')
      .map(({ label }) => label || '(no label)'),
  };
};

/** Calls back for each new frame until told to stop. */
const eachFrame = (
  video: HTMLVideoElement,
  onFrame: (metadata: VideoFrameCallbackMetadata) => boolean | Promise<boolean>,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('the camera delivered no frame for 10 s')),
      10_000,
    );
    const next = (): number =>
      video.requestVideoFrameCallback(async (_, metadata) => {
        try {
          if (await onFrame(metadata)) {
            next();
          } else {
            clearTimeout(timeout);
            resolve();
          }
        } catch (error) {
          clearTimeout(timeout);
          reject(error);
        }
      });
    next();
  });

export const measureFrameRate = async (
  video: HTMLVideoElement,
): Promise<unknown> => {
  const mediaTimes: number[] = [];
  const presented: number[] = [];
  const start = performance.now();
  await eachFrame(video, ({ mediaTime, presentedFrames }) => {
    mediaTimes.push(mediaTime);
    presented.push(presentedFrames);
    return performance.now() - start < 3000;
  });
  const seen = presented.length - 1;
  return {
    ...frameRate(mediaTimes),
    callbacks: seen,
    missedByThePage: presented[seen] - presented[0] - seen,
  };
};

const timeCopies = async (
  video: HTMLVideoElement,
  copy: () => Promise<{ close(): void }>,
): Promise<Timing | string> => {
  try {
    const times: number[] = [];
    await eachFrame(video, async () => {
      const start = performance.now();
      const picture = await copy();
      times.push(performance.now() - start);
      picture.close();
      return times.length < 12;
    });
    return summarize(times.slice(2));
  } catch (error) {
    return `failed: ${String(error)}`;
  }
};

/** A centred crop of 80 % per side: a page plus a margin. */
export const pageCrop = ({
  videoWidth,
  videoHeight,
}: HTMLVideoElement): Rect => ({
  x: Math.round(videoWidth * 0.1),
  y: Math.round(videoHeight * 0.1),
  width: Math.round(videoWidth * 0.8),
  height: Math.round(videoHeight * 0.8),
});

const cropBitmap = (
  video: HTMLVideoElement,
  { x, y, width, height }: Rect,
): Promise<ImageBitmap> => createImageBitmap(video, x, y, width, height);

/**
 * How long the page is busy or waits per copy. Browsers may put off the real
 * work, which then shows up in the upload time of the merge.
 */
export const measureCopies = async (
  video: HTMLVideoElement,
): Promise<unknown> => ({
  videoFrame: await timeCopies(video, async () => new VideoFrame(video)),
  bitmapFull: await timeCopies(video, () => createImageBitmap(video)),
  bitmapCropped: await timeCopies(video, () =>
    cropBitmap(video, pageCrop(video)),
  ),
});

export interface CollectedBurst {
  readonly frames: readonly Frame[];
  readonly report: unknown;
}

/** Collects frames as fast as they come and keeps them all in memory. The caller closes them. */
export const collectBurst = async (
  video: HTMLVideoElement,
  count: number,
  crop?: Rect,
): Promise<CollectedBurst> => {
  const frames: Frame[] = [];
  const mediaTimes: number[] = [];
  const start = performance.now();
  try {
    await eachFrame(video, async ({ mediaTime }) => {
      const bitmap = await (crop
        ? cropBitmap(video, crop)
        : createImageBitmap(video));
      frames.push(
        createFrame(
          { type: 'bitmap', bitmap },
          { timestamp: mediaTime * 1000 },
        ),
      );
      mediaTimes.push(mediaTime);
      return frames.length < count;
    });
  } catch (error) {
    frames.forEach((frame) => frame.close());
    throw new Error(`after ${frames.length} frames: ${String(error)}`);
  }
  const { width, height } = frames[0];
  return {
    frames,
    report: {
      size: `${width} x ${height}`,
      frames: frames.length,
      total: `${Math.round(performance.now() - start)} ms`,
      ...frameRate(mediaTimes),
      megabytesAtFourBytesPerPixel: Math.round(
        (width * height * 4 * frames.length) / 1e6,
      ),
    },
  };
};
