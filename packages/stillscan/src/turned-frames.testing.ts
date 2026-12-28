/** Test helper: a browser that hands out the sensor's picture without its rotation, like Safari on iPhones. */

/** How the held frames have to be turned clockwise to be upright. */
export type HeldTurn = 0 | 90 | 180 | 270;

/** What the browser hands out just now. */
export interface Held {
  readonly turn: HeldTurn;
  /** Nothing but black, without an error, as after the browser lost its pictures. */
  readonly isBlack?: boolean;
  /** There is no picture at all, which is an exception. */
  readonly isMissing?: boolean;
}

const canvas = document.createElement('canvas');

/** NV12 in video range, as iPhones deliver it. */
const toCameraFrame = (
  { data, width, height }: ImageData,
  timestamp: number,
): VideoFrame => {
  const area = width * height;
  const planes = new Uint8Array((area * 3) / 2);
  const lumaAt = (i: number): number =>
    0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  for (let i = 0; i < area; i++) {
    planes[i] = 16.5 + lumaAt(i * 4) * (219 / 255);
  }
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width / 2; x++) {
      const i = (2 * y * width + 2 * x) * 4;
      const luma = lumaAt(i);
      const at = area + y * width + 2 * x;
      planes[at] = 128.5 + ((data[i + 2] - luma) / 1.8556) * (224 / 255);
      planes[at + 1] = 128.5 + ((data[i] - luma) / 1.5748) * (224 / 255);
    }
  }
  return new VideoFrame(planes, {
    format: 'NV12',
    codedWidth: width,
    codedHeight: height,
    timestamp,
    colorSpace: {
      fullRange: false,
      matrix: 'bt709',
      primaries: 'bt709',
      transfer: 'bt709',
    },
  });
};

/** What the sensor holds while the video shows the picture upright. */
const holdFrame = (
  video: HTMLVideoElement,
  { turn, isBlack = false }: Held,
): VideoFrame => {
  const { videoWidth: width, videoHeight: height } = video;
  const isOnItsSide = turn === 90 || turn === 270;
  canvas.width = isOnItsSide ? height : width;
  canvas.height = isOnItsSide ? width : height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    throw new Error('no 2D canvas');
  }
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((-turn * Math.PI) / 180);
  if (!isBlack) {
    context.drawImage(video, -width / 2, -height / 2);
  }
  return toCameraFrame(
    context.getImageData(0, 0, canvas.width, canvas.height),
    video.currentTime * 1e6,
  );
};

/**
 * Replaces every `new VideoFrame(video)` of the page and says nothing about it.
 * `vi.unstubAllGlobals` and `vi.restoreAllMocks` take it back.
 */
export const holdFrames = (held: () => Held): void => {
  const real = VideoFrame;
  vi.stubGlobal(
    'VideoFrame',
    new Proxy(real, {
      construct: (target, args: ConstructorParameters<typeof VideoFrame>) => {
        const source: unknown = args[0];
        if (!(source instanceof HTMLVideoElement)) {
          return new target(...args);
        }
        const now = held();
        if (now.isMissing) {
          throw new DOMException(
            'Video element has no video frame',
            'InvalidStateError',
          );
        }
        return holdFrame(source, now);
      },
    }),
  );
  vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Apple Computer, Inc.');
};
