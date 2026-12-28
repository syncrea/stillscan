/** The looks an app can choose from. */
export type EnhancementPreset = 'original' | 'colour' | 'grey' | 'black-white';

export const ENHANCEMENT_PRESETS = [
  'original',
  'colour',
  'grey',
  'black-white',
] as const satisfies readonly EnhancementPreset[];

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
  readonly evenLight?: number;
  readonly whiteBalance?: number;
  readonly contrast?: number;
  readonly sharpen?: number;
  readonly thresholdBias?: number;
}

/** A look: a preset with optional changes, or an own list of steps. */
export type Enhancement =
  | {
      readonly preset: EnhancementPreset;
      readonly parameters?: EnhancementParameters;
    }
  | { readonly steps: readonly EnhancementStep[] };
