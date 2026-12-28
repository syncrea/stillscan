import { createFrame, type Frame, type Rect } from '@stillscan/core';
import { frameRate, summarize, type Timing } from './report';

/** Opens a camera the way design D5 describes. */
export const openCamera = async (
  video: HTMLVideoElement,
  deviceId: string | undefined,
): Promise<MediaStream> => {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      ...(deviceId
        ? { deviceId: { exact: deviceId } }
        : { facingMode: { ideal: 'environment' } }),
      width: { ideal: 3840 },
      height: { ideal: 2160 },
    },
  });
  video.srcObject = stream;
  await video.play();
  return stream;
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
