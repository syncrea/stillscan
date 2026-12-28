import {
  attachFrame,
  detachFrame,
  frameTransferables,
  isFrame,
  type ErrorCode,
  type Frame,
  type FrameMessage,
  type Result,
  type StageContext,
} from '@stillscan/core';

/** One thing the worker can do. Every stage has this shape. */
export type Operation<TInput = never, TOutput = unknown> = (
  input: TInput,
  context: StageContext,
) => Promise<Result<TOutput, ErrorCode>>;

/** Everything a worker can do, by name. Write it as a `type`, or use `typeof handlers`. */
export type Operations = Readonly<Record<string, Operation>>;

/** The part of `Worker`, `MessagePort` and a worker's `self` that is needed here. */
export interface Endpoint {
  postMessage(message: unknown, transfer: Transferable[]): void;
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<unknown>) => void,
  ): void;
}

export type ToWorker =
  | {
      readonly type: 'call';
      readonly id: number;
      readonly name: string;
      readonly input: unknown;
    }
  | { readonly type: 'abort'; readonly id: number };

export type FromWorker =
  | { readonly type: 'ready' }
  | { readonly type: 'done'; readonly id: number; readonly output: unknown }
  | { readonly type: 'threw'; readonly id: number; readonly message: string };

const FRAME_KEY = 'stillscan:frame';

interface PackedFrame {
  readonly [FRAME_KEY]: FrameMessage;
}

const isPackedFrame = (value: object): value is PackedFrame =>
  FRAME_KEY in value;

/** Rebuilds arrays and plain objects; everything else (typed arrays, bitmaps, ...) is a leaf. */
const mapDeep = (
  value: unknown,
  replace: (value: object) => { readonly replacement: unknown } | undefined,
): unknown => {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const replaced = replace(value);
  if (replaced) {
    return replaced.replacement;
  }
  if (Array.isArray(value)) {
    return value.map((item) => mapDeep(item, replace));
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, mapDeep(item, replace)]),
  );
};

/** All frames inside a value. */
export const framesIn = (value: unknown): readonly Frame[] => {
  const frames: Frame[] = [];
  mapDeep(value, (item) => {
    if (!isFrame(item)) {
      return undefined;
    }
    frames.push(item);
    return { replacement: item };
  });
  return frames;
};

/** Ports always move: that is the only way they can be sent. */
const portsIn = (value: unknown): readonly MessagePort[] => {
  const ports: MessagePort[] = [];
  mapDeep(value, (item) => {
    if (isFrame(item)) {
      return { replacement: item };
    }
    if (typeof MessagePort !== 'undefined' && item instanceof MessagePort) {
      ports.push(item);
    }
    return undefined;
  });
  return ports;
};

export const closeFramesIn = (value: unknown): void =>
  framesIn(value).forEach((frame) => frame.close());

/** Posts a message with its frames, either moving them or sending copies. */
export const post = (
  endpoint: Endpoint,
  message: ToWorker | FromWorker,
  frames: 'move' | 'copy',
): void => {
  if (frames === 'copy') {
    const packed = mapDeep(message, (item) => {
      if (!isFrame(item)) {
        return undefined;
      }
      const { content, timestamp, origin } = item;
      const copy = { content, timestamp, ...(origin && { origin }) };
      return { replacement: { [FRAME_KEY]: copy } };
    });
    endpoint.postMessage(packed, [...portsIn(packed)]);
    return;
  }
  const moved: FrameMessage[] = [];
  try {
    const packed = mapDeep(message, (item) => {
      if (!isFrame(item)) {
        return undefined;
      }
      const detached = detachFrame(item);
      moved.push(detached);
      return { replacement: { [FRAME_KEY]: detached } };
    });
    endpoint.postMessage(packed, [
      ...moved.flatMap(frameTransferables),
      ...portsIn(packed),
    ]);
  } catch (error) {
    // Nobody will receive these frames any more.
    moved.forEach((frame) => attachFrame(frame).close());
    throw error;
  }
};

/** Turns received data back into values with frames. */
export const unpack = (data: unknown): unknown =>
  mapDeep(data, (item) =>
    isPackedFrame(item)
      ? { replacement: attachFrame(item[FRAME_KEY]) }
      : undefined,
  );
