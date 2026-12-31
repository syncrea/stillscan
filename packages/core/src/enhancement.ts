/**
 * The looks an app can choose from: `original` changes nothing, `colour` evens
 * out the light and makes the paper white, `grey` does the same without colour,
 * and `black-white` leaves only black and white pixels.
 */
export type EnhancementPreset = 'original' | 'colour' | 'grey' | 'black-white';

/** All looks, in the order to show them in. */
export const ENHANCEMENT_PRESETS = [
  'original',
  'colour',
  'grey',
  'black-white',
] as const satisfies readonly EnhancementPreset[];

/**
 * The look of new pages unless `enhancement` in the options says otherwise.
 * @defaultValue `'colour'`
 */
export const DEFAULT_ENHANCEMENT_PRESET: EnhancementPreset = 'colour';

/**
 * One step of a look. Steps only redistribute what the camera saw. Every
 * `strength` runs from 0 (no effect) to 1 (full effect). A `radius` is a
 * share of the page's long side, so a look does not depend on the resolution.
 */
export type EnhancementStep =
  /** Evens out shadows and falling light by dividing by the paper's brightness. */
  | {
      readonly type: 'even-light';
      readonly strength: number;
      readonly radius: number;
    }
  /** Makes the paper neutral. */
  | { readonly type: 'white-balance'; readonly strength: number }
  /** Stretches the range between ink and paper. */
  | { readonly type: 'contrast'; readonly strength: number }
  /** Removes the colour. */
  | { readonly type: 'grey' }
  /** Makes edges clearer. */
  | {
      readonly type: 'sharpen';
      readonly strength: number;
      readonly radius: number;
    }
  /** Turns everything into black or white. `bias` above 0 keeps more white, below 0 more black. */
  | {
      readonly type: 'threshold';
      readonly radius: number;
      readonly bias: number;
    };

export type EnhancementStepType = EnhancementStep['type'];

/**
 * Changes to a preset. They apply to the steps the preset has; a strength for
 * a step it does not have is ignored.
 */
export interface EnhancementParameters {
  /** Strength of `even-light`, 0 to 1. */
  readonly evenLight?: number;
  /** Strength of `white-balance`, 0 to 1. At 0 coloured paper keeps its colour. */
  readonly whiteBalance?: number;
  /** Strength of `contrast`, 0 to 1. */
  readonly contrast?: number;
  /** Strength of `sharpen`, 0 to 1. */
  readonly sharpen?: number;
  /** `bias` of `threshold`: above 0 keeps more white, below 0 more black. */
  readonly thresholdBias?: number;
}

/** A look: a preset with optional changes, or an own list of steps. */
export type Enhancement =
  /** A ready-made look. */
  | {
      readonly preset: EnhancementPreset;
      readonly parameters?: EnhancementParameters;
    }
  /** A look of your own. The steps run in this order. */
  | { readonly steps: readonly EnhancementStep[] };
