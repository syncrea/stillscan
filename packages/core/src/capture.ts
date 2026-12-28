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

export interface CaptureSettings {
  readonly strategy: CaptureStrategy;
  /**
   * Noise at which a stack is good enough: the standard deviation on blank
   * paper as a share of the paper's brightness. 0 always uses the full time.
   */
  readonly noiseTarget: number;
  /** Milliseconds a capture may wait for more frames after it was asked for. */
  readonly timeLimit: number;
  /** Frames a stack needs at least, counting the reference. */
  readonly minStacked: number;
  /**
   * Memory in bytes for the running picture and all frames at hand. A tight
   * limit means fewer frames at hand, never smaller ones. Two frames and the
   * running picture are the least it takes.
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
  | {
      readonly strategy: 'stacked';
      readonly frameCount: number;
      readonly stopReason: StopReason;
      /** Noise that is left, in the unit of `noiseTarget`. */
      readonly noise: number;
    }
  | {
      readonly strategy: 'sharpest';
      readonly frameCount: 1;
      readonly stopReason: StopReason;
      readonly reason: FallbackReason;
    };

/** The picture a capture led to. The receiver owns the frame. */
export interface CaptureResult {
  readonly frame: Frame;
  /** The page's corners that came with this very frame, in its pixels. They may be a moment older than the frame. */
  readonly quad?: Quad;
  readonly origin: CaptureOrigin;
}
