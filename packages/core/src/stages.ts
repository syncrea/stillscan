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

/** The GPU cannot be used, or was taken away. */
type GraphicsCode = 'graphics-unavailable' | 'graphics-lost';

// --- detect -----------------------------------------------------------------

/** Where to look for a page. */
export interface DetectInput {
  /** A live picture, or one that is to become a page. */
  readonly frame: Frame;
}

/** The page in a frame, in that frame's pixels, or that there is none. */
export type Detection =
  /** There is a page. */
  | {
      readonly found: true;
      /** Its corners. */
      readonly quad: Quad;
      /** 0 to 1. */
      readonly confidence: number;
    }
  /** There is no page. */
  | { readonly found: false };

/** Finds the page in a picture. */
export type DetectStage = Stage<DetectInput, Detection, 'detection-failed'>;

// --- score ------------------------------------------------------------------

/** What to judge. */
export interface ScoreInput {
  /** The picture to judge. */
  readonly frame: Frame;
  /** Measure only here, so a sharp desk does not hide a blurry page. */
  readonly quad?: Quad;
  /** How long the frame was exposed, in milliseconds. Left out when nobody knows, which is the usual case. */
  readonly exposureTime?: number;
}

/** How good a frame is. */
export interface FrameScore {
  /** Higher is sharper. Only comparable between frames of the same scene and size. */
  readonly sharpness: number;
  /** Mean brightness, 0 (black) to 1 (white), sRGB-encoded. */
  readonly brightness: number;
  /**
   * Noise on blank paper, in the unit of `CaptureSettings.noiseTarget`. It
   * decides whether frames are merged and how many. Without it the first
   * merged frames have to tell.
   */
  readonly noise?: number;
  /**
   * How far the page moved in the picture while this frame was exposed, as a
   * share of the page's size (the square root of its area). Print smears by as
   * much; 0.001 is a quarter of a millimetre on A4. The built-in stage works it
   * out from the frame before, so it is an estimate, and missing for the first
   * frame. Without it, nothing waits for the page to rest.
   */
  readonly blur?: number;
}

/** Judges how sharp and how bright a frame is. */
export type ScoreStage = Stage<
  ScoreInput,
  FrameScore,
  'capture-failed' | GraphicsCode
>;

// --- align ------------------------------------------------------------------

/** Which frames to compare. */
export interface AlignInput {
  /** The frame the others are laid over. */
  readonly reference: Frame;
  /** Without the reference. */
  readonly frames: readonly Frame[];
  /** The page in the reference, if known. */
  readonly quad?: Quad;
  /**
   * The page in each of `frames`, in the same order, where it is known. Only
   * a place to start from: they may be a moment older than their frames.
   */
  readonly quads?: readonly (Quad | undefined)[];
}

/** Why a frame could not be laid over the reference. */
export type MisalignmentReason =
  /** There is next to nothing on the page to hold on to. */
  | 'too-few-features'
  /** Too few places of the reference were found again where they should be. */
  | 'too-few-matches'
  /** They were found, but fit too badly or leave parts of the page to chance. */
  | 'error-too-large'
  /** The page would have changed its size or shape more than a hand can do. */
  | 'moved-too-far';

/** Why a frame was not aligned, with the numbers behind it. Lengths are in pixels of the frame. */
export interface Misalignment {
  /** The first check that failed. */
  readonly reason: MisalignmentReason;
  /** Places on the reference that were looked for. */
  readonly features: number;
  /** Those that were found again somewhere. */
  readonly tracked: number;
  /** Those that agree on one movement of the page. */
  readonly agreeing: number;
  /** Typical distance between them after aligning. Missing when it did not come to that. */
  readonly residual?: number;
  /** How far off the mapping may be at the worst corner of the page. */
  readonly uncertainty?: number;
  /** How far the page's corners moved in the picture, on average, as far as anybody knows. */
  readonly moved?: number;
}

/** How a frame lies relative to the reference. */
export type Alignment =
  /** It fits. */
  | {
      readonly aligned: true;
      /** From the reference's pixels to this frame's pixels. */
      readonly referenceToFrame: Homography;
      /** Typical distance between matched points after aligning, in pixels. */
      readonly residual: number;
    }
  /** It does not fit and is left out. */
  | {
      readonly aligned: false;
      /** For a developer's log. */
      readonly why?: Misalignment;
    };

/**
 * Finds out how frames lie over each other. One entry per input frame, in the same order. A running stack asks for one
 * frame at a time with the same reference, so an implementation may remember
 * what it worked out about a reference (but not the frame itself).
 */
export type AlignStage = Stage<
  AlignInput,
  readonly Alignment[],
  'capture-failed' | GraphicsCode
>;

// --- fuse -------------------------------------------------------------------

/** A frame and how it lies. */
export interface AlignedFrame {
  /** The picture. */
  readonly frame: Frame;
  /** From the reference's pixels to this frame's pixels. */
  readonly referenceToFrame: Homography;
}

/** What a stack starts from. */
export interface FuseInput {
  /** The first frame of the stack. The result has its size and origin. */
  readonly reference: Frame;
  /** The page in the reference, if known. The readings are taken there. */
  readonly quad?: Quad;
}

/** One more frame for a stack. */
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

/** Why merging can fail. */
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

/** What to straighten. */
export interface RectifyInput {
  /** The picture with the page in it. */
  readonly frame: Frame;
  /** The page, in the frame's pixels. */
  readonly quad: Quad;
  /** Skips the estimate and uses these proportions. */
  readonly proportions?: PageProportions;
  /** Focal length in pixels of the full picture, if known. */
  readonly focalLength?: number;
}

/** A straightened page. */
export interface RectifiedPage {
  /** The page alone, seen from straight above. */
  readonly frame: Frame;
  /** The proportions it was given. */
  readonly proportions: PageProportions;
}

/** Cuts the page out and straightens it. */
export type RectifyStage = Stage<
  RectifyInput,
  RectifiedPage,
  'invalid-corners' | 'image-too-large' | GraphicsCode
>;

// --- enhance ----------------------------------------------------------------

/** What to enhance. */
export interface EnhanceInput {
  /** The straightened page, never an already enhanced one. */
  readonly frame: Frame;
  /** What to do, in this order. Empty for the look `original`. */
  readonly steps: readonly EnhancementStep[];
  /** How many frames were stacked. More frames mean less noise, so sharpening can be stronger. */
  readonly frameCount: number;
}

/** Gives the page its look. */
export type EnhanceStage = Stage<
  EnhanceInput,
  Frame,
  'image-too-large' | GraphicsCode
>;

/** All replaceable stages. */
export interface Stages {
  /** Finds the page. */
  readonly detect: DetectStage;
  /** Judges a frame. */
  readonly score: ScoreStage;
  /** Lays frames over each other. */
  readonly align: AlignStage;
  /** Merges them into one picture. */
  readonly fuse: FuseStage;
  /** Straightens the page. */
  readonly rectify: RectifyStage;
  /** Gives it its look. */
  readonly enhance: EnhanceStage;
}
