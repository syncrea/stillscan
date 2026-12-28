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

/**
 * One entry per input frame, in the same order. A running stack asks for one
 * frame at a time with the same reference, so an implementation may remember
 * what it worked out about a reference (but not the frame itself).
 */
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
  /** The first frame of the stack. The result has its size and origin. */
  readonly reference: Frame;
  /** The page in the reference, if known. The readings are taken there. */
  readonly quad?: Quad;
}

export interface StackAddition extends AlignedFrame {
  /**
   * Frames that are in the stack already and still at hand, the reference
   * among them. A stack that finds out late that a finger was in the way can
   * take the covered part from them.
   */
  readonly earlier: readonly AlignedFrame[];
}

/** What a stack knows about its picture so far. */
export interface StackReading {
  /** Frames in the stack, counting the reference. */
  readonly frameCount: number;
  /** Noise that is left on blank paper, as a share of the paper's brightness (standard deviation). */
  readonly noise: number;
  /** Edge sharpness, as a share of the reference's. */
  readonly sharpness: number;
  /**
   * Whether clearly more frames agree than disagree everywhere on the page.
   * After a finger in one of three frames, two more have to confirm what is
   * under it.
   */
  readonly isSettled: boolean;
}

type FuseCode = 'capture-failed' | GraphicsCode;

/**
 * A picture that gets better with every frame. Its memory does not grow with
 * their number. Calls must not overlap. After a failure only `close` makes
 * sense.
 */
export interface FrameStack {
  /** Merges one more frame. All frames are borrowed. */
  readonly add: Stage<StackAddition, StackReading, FuseCode>;
  /** The picture so far, as a new frame that belongs to the caller. More frames can follow. */
  readonly read: (
    context: StageContext,
  ) => Promise<Result<Frame, FuseCode | 'aborted' | 'out-of-memory'>>;
  /** Frees the memory. Calling it again does nothing. */
  readonly close: () => void;
}

/**
 * Opens a stack on a reference frame; frames are then added one by one, as
 * they come. The stack belongs to the caller, who closes it. It does not judge
 * whether the result is worth using: that is up to the capture around it.
 */
export type FuseStage = Stage<FuseInput, FrameStack, FuseCode>;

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
