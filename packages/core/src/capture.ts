import type { Frame } from './frame';

/** `stacked` merges the burst; `sharpest` picks its best frame. */
export type CaptureStrategy = 'stacked' | 'sharpest';

/** Why a capture returned the sharpest frame instead of a stack. */
export type FallbackReason =
  /** The app asked for `sharpest`. Not a problem. */
  | 'requested'
  /** Fewer than three frames of the burst were sharp enough. */
  | 'too-few-sharp'
  /** Fewer than three frames could be aligned, for example because the page moved. */
  | 'too-few-aligned'
  /** The stack came out less sharp than the best frame. */
  | 'less-sharp'
  /** Aligning or merging failed, for example because the GPU was lost. */
  | 'stacking-failed';

export interface CaptureSettings {
  readonly strategy: CaptureStrategy;
  /** Frames to collect at most. */
  readonly maxFrames: number;
  /** Frames to merge at most, counting the reference. */
  readonly maxStacked: number;
  /** Frames a stack needs at least, counting the reference. */
  readonly minStacked: number;
  /** Memory the kept frames may take. Fewer frames are kept, never smaller ones. */
  readonly memoryLimit: number;
}

export const DEFAULT_CAPTURE_SETTINGS: CaptureSettings = {
  strategy: 'stacked',
  maxFrames: 15,
  maxStacked: 10,
  minStacked: 3,
  memoryLimit: 225_000_000,
};

/** How a picture came about. */
export type CaptureOrigin =
  | { readonly strategy: 'stacked'; readonly frameCount: number }
  | {
      readonly strategy: 'sharpest';
      readonly frameCount: 1;
      readonly reason: FallbackReason;
    };

/** The picture a burst led to. The receiver owns the frame. */
export interface CaptureResult {
  readonly frame: Frame;
  readonly origin: CaptureOrigin;
}
