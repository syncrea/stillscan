import type { Frame } from '@stillscan/core';

export interface NewestFirstOptions<TResult> {
  /** The slow step. It owns the frame. */
  readonly run: (frame: Frame, signal: AbortSignal) => Promise<TResult>;
  /** Not called any more after `stop()`. */
  readonly onResult: (result: TResult) => void;
  /** `run` threw, which is a bug. The next frame runs all the same. */
  readonly onError: (error: unknown) => void;
}

export interface NewestFirst {
  /** Hands over a frame. It runs at once, waits as the newest, or is closed when a newer one comes. */
  readonly offer: (frame: Frame) => void;
  /** Lets a source skip the work of copying a frame that would only wait. */
  readonly isIdle: () => boolean;
  /** Aborts the running step, closes the waiting frame and every frame offered later. */
  readonly stop: () => void;
}

/** Runs a slow step on live frames: one at a time, always the newest, never a queue. */
export const createNewestFirst = <TResult>({
  run,
  onResult,
  onError,
}: NewestFirstOptions<TResult>): NewestFirst => {
  const controller = new AbortController();
  const { signal } = controller;
  let isRunning = false;
  let waiting: Frame | undefined;

  const start = async (first: Frame): Promise<void> => {
    isRunning = true;
    let next: Frame | undefined = first;
    while (next) {
      try {
        const result = await run(next, signal);
        if (!signal.aborted) {
          onResult(result);
        }
      } catch (error) {
        onError(error);
      }
      next = waiting;
      waiting = undefined;
    }
    isRunning = false;
  };

  return {
    offer: (frame) => {
      if (signal.aborted) {
        frame.close();
      } else if (isRunning) {
        waiting?.close();
        waiting = frame;
      } else {
        void start(frame);
      }
    },
    isIdle: () => !isRunning,
    stop: () => {
      controller.abort();
      waiting?.close();
      waiting = undefined;
    },
  };
};
