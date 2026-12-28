import type { Frame } from './frame';
import type { Quad } from './quad';

/** `stacked` merges good frames into one picture; `sharpest` picks the best frame. */
export type CaptureStrategy = 'stacked' | 'sharpest';

/** Why a capture returned the sharpest frame instead of a stack. */
export type FallbackReason =
  /** The app asked for `sharpest`. Not a problem. */
  | 'requested'
  /** Too few frames were sharp enough, or came in time. */
  | 'too-few-sharp'
  /** Too few frames could be aligned, for example because the page moved. */
  | 'too-few-aligned'
  /** The stack came out less sharp than the best frame. */
  | 'less-sharp'
  /** Aligning or merging failed, for example because the GPU was lost. */
  | 'stacking-failed';

/** Why a capture did not wait for more frames. */
export type StopReason =
  /** The picture is as good as asked for. */
  | 'target-reached'
  /** One more frame would hardly change the picture. */
  | 'no-gain'
  /** The time was up. The picture is as good as it got. */
  | 'time-up'
  /** Stacking failed, so waiting made no sense. */
  | 'stacking-failed';

/** How a picture is taken. */
export interface CaptureSettings {
  /**
   * Whether frames are merged.
   * @defaultValue `'stacked'`
   */
  readonly strategy: CaptureStrategy;
  /**
   * Noise at which a stack is good enough: the standard deviation on blank
   * paper as a share of the paper's brightness. 0 goes on until more frames would hardly help, or the time is up.
   * @defaultValue `0.003`
   */
  readonly noiseTarget: number;
  /**
   * Milliseconds a capture may wait for more frames after it was asked for.
   * @defaultValue `2000`
   */
  readonly timeLimit: number;
  /**
   * Frames a stack needs at least, counting the reference. With fewer, the
   * sharpest frame is used.
   * @defaultValue `3`
   */
  readonly minStacked: number;
  /**
   * Memory in bytes for the running picture and all frames at hand. A tight
   * limit means fewer frames at hand, never smaller ones. Two frames and the
   * running picture are the least it takes.
   * @defaultValue `305_000_000`
   */
  readonly memoryLimit: number;
}

export const DEFAULT_CAPTURE_SETTINGS: CaptureSettings = {
  strategy: 'stacked',
  noiseTarget: 0.003,
  timeLimit: 2000,
  minStacked: 3,
  memoryLimit: 305_000_000,
};

/** How a picture came about. */
export type CaptureOrigin =
  /** Several frames were merged. */
  | {
      readonly strategy: 'stacked';
      /** Frames in the picture. */
      readonly frameCount: number;
      /** Why no more frames were waited for. */
      readonly stopReason: StopReason;
      /** Noise that is left, in the unit of `noiseTarget`. */
      readonly noise: number;
    }
  /** The picture is the best single frame. */
  | {
      readonly strategy: 'sharpest';
      readonly frameCount: 1;
      /** Why no more frames were waited for. */
      readonly stopReason: StopReason;
      /** Why there is no stack. */
      readonly reason: FallbackReason;
    };

/** The picture a capture led to. The receiver owns the frame. */
export interface CaptureResult {
  readonly frame: Frame;
  /** The page's corners that came with this very frame, in its pixels. They may be a moment older than the frame. */
  readonly quad?: Quad;
  readonly origin: CaptureOrigin;
}
