import { enhancementSteps, PRESET_STEPS } from './presets';

describe('enhancementSteps', () => {
  it('changes only what the parameters name', () => {
    const steps = enhancementSteps({
      preset: 'colour',
      parameters: { sharpen: 0, thresholdBias: 1 },
    });
    expect(steps).toEqual(
      PRESET_STEPS.colour.map((step) =>
        step.type === 'sharpen' ? { ...step, strength: 0 } : step,
      ),
    );
  });

  it('passes own steps through', () => {
    const steps = [{ type: 'grey' }] as const;
    expect(enhancementSteps({ steps })).toBe(steps);
  });
});
