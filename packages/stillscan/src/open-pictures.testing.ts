/** Test helper: finds pictures that nobody closed, on the page and in the worker. */

const CHANNEL = 'stillscan-open-pictures';

/** Remembers every picture made from here on. Returns how many are still open. */
const watchPictures = (): (() => number) => {
  const isOpen: (() => boolean)[] = [];
  // Closed and given away look the same: a picture without a size or a format.
  const watchFrame = (frame: VideoFrame): VideoFrame => {
    isOpen.push(() => frame.format !== null);
    return frame;
  };
  const watchBitmap = (bitmap: ImageBitmap): ImageBitmap => {
    isOpen.push(() => bitmap.width > 0);
    return bitmap;
  };
  const Original = globalThis.VideoFrame;
  const clone = Original.prototype.clone;
  Original.prototype.clone = function (this: VideoFrame): VideoFrame {
    return watchFrame(clone.call(this));
  };
  globalThis.VideoFrame = new Proxy(Original, {
    construct: (target, args) =>
      watchFrame(new target(...(args as [HTMLVideoElement]))),
  });
  const create = globalThis.createImageBitmap.bind(globalThis) as (
    ...args: unknown[]
  ) => Promise<ImageBitmap>;
  globalThis.createImageBitmap = (async (...args: unknown[]) =>
    watchBitmap(await create(...args))) as typeof createImageBitmap;
  // Received pictures arrive in messages, not through any of these.
  globalThis.addEventListener('message', (event) => {
    const visit = (value: unknown): void => {
      if (value instanceof Original) {
        watchFrame(value);
      } else if (value instanceof ImageBitmap) {
        watchBitmap(value);
      } else if (
        value &&
        typeof value === 'object' &&
        !ArrayBuffer.isView(value)
      ) {
        Object.values(value).forEach(visit);
      }
    };
    visit((event as MessageEvent<unknown>).data);
  });
  return () => isOpen.filter((check) => check()).length;
};

/** In the worker: answers how many pictures are open. */
export const answerOpenPictures = (): void => {
  const count = watchPictures();
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = ({ data }) => {
    if (data === 'count') {
      channel.postMessage(count());
    }
  };
};

/** The finder and the maker. */
const WORKERS = 2;

/** On the page: counts both sides, the workers together. */
export const countOpenPictures = (): (() => Promise<{
  readonly page: number;
  readonly worker: number;
}>) => {
  const count = watchPictures();
  return async () => {
    const channel = new BroadcastChannel(CHANNEL);
    const worker = await new Promise<number>((resolve) => {
      const counts: number[] = [];
      channel.onmessage = ({ data }) => {
        if (typeof data === 'number') {
          counts.push(data);
        }
        if (counts.length === WORKERS) {
          resolve(counts.reduce((sum, open) => sum + open, 0));
        }
      };
      channel.postMessage('count');
    });
    channel.close();
    return { page: count(), worker };
  };
};
