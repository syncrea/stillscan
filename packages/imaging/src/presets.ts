import type {
  Enhancement,
  EnhancementParameters,
  EnhancementPreset,
  EnhancementStep,
} from '@stillscan/core';

const EVEN_LIGHT = { type: 'even-light', strength: 1, radius: 0.012 } as const;
const SHARPEN = { type: 'sharpen', strength: 0.5, radius: 0.0004 } as const;

/** The steps behind each preset. A copy of one is a good start for an own look. */
export const PRESET_STEPS: Readonly<
  Record<EnhancementPreset, readonly EnhancementStep[]>
> = {
  original: [],
  colour: [
    EVEN_LIGHT,
    { type: 'white-balance', strength: 1 },
    SHARPEN,
    { type: 'contrast', strength: 1 },
  ],
  grey: [
    EVEN_LIGHT,
    { type: 'white-balance', strength: 1 },
    { type: 'grey' },
    SHARPEN,
    { type: 'contrast', strength: 1 },
  ],
  // The threshold looks at the colours itself, so there is no `grey` step.
  'black-white': [
    EVEN_LIGHT,
    { type: 'white-balance', strength: 1 },
    { type: 'threshold', radius: 0.008, bias: 0 },
  ],
};

const adjustStep = (
  step: EnhancementStep,
  parameters: EnhancementParameters,
): EnhancementStep => {
  switch (step.type) {
    case 'even-light':
      return { ...step, strength: parameters.evenLight ?? step.strength };
    case 'white-balance':
      return { ...step, strength: parameters.whiteBalance ?? step.strength };
    case 'contrast':
      return { ...step, strength: parameters.contrast ?? step.strength };
    case 'sharpen':
      return { ...step, strength: parameters.sharpen ?? step.strength };
    case 'threshold':
      return { ...step, bias: parameters.thresholdBias ?? step.bias };
    case 'grey':
      return step;
  }
};

/** The steps of a look, for `EnhanceInput.steps`. */
export const enhancementSteps = (
  enhancement: Enhancement,
): readonly EnhancementStep[] =>
  'steps' in enhancement
    ? enhancement.steps
    : PRESET_STEPS[enhancement.preset].map((step) =>
        adjustStep(step, enhancement.parameters ?? {}),
      );
