import type { Frame, Rect, Result, Size } from '@stillscan/core';

export interface WatchOptions {
  /** Gets the newest picture. It owns the frame and closes it soon: a camera stalls when its frames are held. */
  readonly onFrame: (frame: Frame) => void;
  /** Asked before a frame is made. Return `false` to skip it, for example while detection is busy. */
  readonly isReady?: () => boolean;
}

export interface BurstOptions {
  /** Pictures to deliver, at least 1. A source that has only one, such as a file, delivers fewer. */
  readonly count: number;
  /** The part to keep, in pixels of the full picture. Cut to the picture and rounded outwards. */
  readonly crop?: Rect;
  readonly signal?: AbortSignal;
  /**
   * Gets each picture as it arrives and owns it. The frames are copies, so
   * they can be kept. While a returned promise is pending no further picture
   * is taken; return nothing to get every frame.
   */
  readonly onFrame: (frame: Frame) => void | Promise<void>;
}

export type BurstFailureCode =
  | 'not-running'
  /** The signal was aborted, or the source was stopped or switched. */
  | 'aborted'
  | 'camera-ended'
  /** No pictures came, copying failed, or the picture changed its size. */
  | 'capture-failed';

/** Where pictures come from. The camera is one; a file or a still photo could be another. */
export interface PictureSource {
  /** Size of the full picture now. It swaps when the phone is turned. `undefined` while there is no picture. */
  readonly size: Size | undefined;
  /**
   * Hands out live pictures until the returned function is called. It may be
   * called before the source runs and goes on across stops and switches.
   * There is one consumer at a time; a second one throws.
   */
  watch(options: WatchOptions): () => void;
  /**
   * Hands out consecutive pictures of the same size and resolves with how
   * many. After a failure, the frames already handed out still belong to the
   * receiver.
   */
  burst(options: BurstOptions): Promise<Result<number, BurstFailureCode>>;
}
