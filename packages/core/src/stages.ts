import type { EnhancementStep } from './enhancement';
import type { Frame } from './frame';
import type { Homography } from './homography';
import type { PageProportions } from './page-size';
import type { Quad } from './quad';
import type { ErrorCode, Result } from './result';

/** What every stage gets besides its input. */
export interface StageContext {
  /** Aborted when nobody needs the result any more. A stage then returns `aborted` as soon as it can. */
  readonly signal: AbortSignal;
}

/**
 * A step of the pipeline. All stages follow the same rules:
 *
 * - **Frames in the input are borrowed.** Do not close them, do not keep them
 *   after the promise settles.
 * - **Frames in the output belong to the caller**, and are always new ones,
 *   never an input frame. On failure or abort a stage closes what it made.
 * - Expected failures are results with a code. Exceptions mean a bug.
 */
export type Stage<TInput, TOutput, TCode extends ErrorCode = never> = (
  input: TInput,
  context: StageContext,
) => Promise<Result<TOutput, TCode | 'aborted' | 'out-of-memory'>>;

type GraphicsCode = 'graphics-unavailable' | 'graphics-lost';

// --- detect -----------------------------------------------------------------

export interface DetectInput {
  readonly frame: Frame;
}

/** The page in a frame, in that frame's pixels, or that there is none. */
export type Detection =
  | {
      readonly found: true;
      readonly quad: Quad;
      /** 0 to 1. */
      readonly confidence: number;
    }
  | { readonly found: false };

export type DetectStage = Stage<DetectInput, Detection, 'detection-failed'>;

// --- score ------------------------------------------------------------------

export interface ScoreInput {
  readonly frame: Frame;
  /** Measure only here, so a sharp desk does not hide a blurry page. */
  readonly quad?: Quad;
}

export interface FrameScore {
  /** Higher is sharper. Only comparable between frames of the same scene and size. */
  readonly sharpness: number;
  /** Mean brightness, 0 (black) to 1 (white), sRGB-encoded. */
  readonly brightness: number;
}

export type ScoreStage = Stage<
  ScoreInput,
  FrameScore,
  'capture-failed' | GraphicsCode
>;

// --- align ------------------------------------------------------------------

export interface AlignInput {
  readonly reference: Frame;
  /** Without the reference. */
  readonly frames: readonly Frame[];
  /** The page in the reference, if known. */
  readonly quad?: Quad;
}

/** How a frame lies relative to the reference. */
export type Alignment =
  | {
      readonly aligned: true;
      /** From the reference's pixels to this frame's pixels. */
      readonly referenceToFrame: Homography;
      /** Typical distance between matched points after aligning, in pixels. */
      readonly residual: number;
    }
  | { readonly aligned: false };

/** One entry per input frame, in the same order. */
export type AlignStage = Stage<
  AlignInput,
  readonly Alignment[],
  'capture-failed' | GraphicsCode
>;

// --- fuse -------------------------------------------------------------------

export interface AlignedFrame {
  readonly frame: Frame;
  readonly referenceToFrame: Homography;
}

export interface FuseInput {
  readonly reference: Frame;
  /** Without the reference. */
  readonly frames: readonly AlignedFrame[];
}

/**
 * Merges the frames onto the reference's pixel grid: same size, same origin.
 * It does not judge the result; falling back to the sharpest frame is decided
 * by the capture around it.
 */
export type FuseStage = Stage<
  FuseInput,
  Frame,
  'capture-failed' | GraphicsCode
>;

// --- rectify ----------------------------------------------------------------

export interface RectifyInput {
  readonly frame: Frame;
  /** The page, in the frame's pixels. */
  readonly quad: Quad;
  /** Skips the estimate and uses these proportions. */
  readonly proportions?: PageProportions;
  /** Focal length in pixels of the full picture, if known. */
  readonly focalLength?: number;
}

export interface RectifiedPage {
  readonly frame: Frame;
  readonly proportions: PageProportions;
}

export type RectifyStage = Stage<
  RectifyInput,
  RectifiedPage,
  'invalid-corners' | 'image-too-large' | GraphicsCode
>;

// --- enhance ----------------------------------------------------------------

export interface EnhanceInput {
  /** The straightened page, never an already enhanced one. */
  readonly frame: Frame;
  readonly steps: readonly EnhancementStep[];
  /** How many frames were stacked. More frames mean less noise, so sharpening can be stronger. */
  readonly frameCount: number;
}

export type EnhanceStage = Stage<
  EnhanceInput,
  Frame,
  'image-too-large' | GraphicsCode
>;

/** All replaceable stages. */
export interface Stages {
  readonly detect: DetectStage;
  readonly score: ScoreStage;
  readonly align: AlignStage;
  readonly fuse: FuseStage;
  readonly rectify: RectifyStage;
  readonly enhance: EnhanceStage;
}
