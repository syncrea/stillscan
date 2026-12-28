import { createRandom } from '@stillscan/testing';
import { updateNoise, type NoiseState } from './noise';

describe('updateNoise', () => {
  it.each([
    ['equally noisy frames', () => 0.05],
    [
      'a reference noisier than the rest',
      (i: number) => (i === 0 ? 0.05 : 0.035),
    ],
  ])('finds the noise of a mean of %s', (_, deviationOf) => {
    const random = createRandom(1);
    const count = 4000;
    const frame = (index: number): Float64Array =>
      Float64Array.from(
        { length: count },
        () => 0.7 + deviationOf(index) * random.normal(),
      );
    const mean = frame(0);
    let state: NoiseState | undefined;
    for (let i = 1; i < 12; i++) {
      const next = frame(i);
      mean.forEach((value, k) => {
        mean[k] = value + (next[k] - value) / (i + 1);
      });
      const difference =
        mean.reduce((sum, value, k) => sum + (next[k] - value) ** 2, 0) / count;
      state = updateNoise(state, difference);
    }
    const actual =
      mean.reduce((sum, value) => sum + (value - 0.7) ** 2, 0) / count;
    expect(state?.frameCount).toBe(12);
    expect((state?.variance ?? 0) / actual).toBeGreaterThan(0.85);
    expect((state?.variance ?? 0) / actual).toBeLessThan(1.15);
  });
});
