import { estimateGain } from './gains';

const spotsOf = (
  count: number,
  valueAt: (spot: number) => number,
  alpha = 1,
): readonly number[] =>
  Array.from({ length: count }, (_, spot) => {
    const value = valueAt(spot);
    return [value, value, value, alpha];
  }).flat();

describe('estimateGain', () => {
  it('brings a frame to the brightness of the picture, although a finger covers a part', () => {
    const paper = (spot: number): number => 0.4 + spot / 250;
    const gain = estimateGain(
      spotsOf(100, paper),
      spotsOf(100, (spot) => (spot < 40 ? 0.2 : paper(spot) * 0.9)),
    );
    gain.forEach((factor) => expect(factor).toBeCloseTo(1 / 0.9, 5));
  });

  it('leaves a frame alone that shows nothing of the page', () => {
    const gain = estimateGain(
      spotsOf(10, () => 0.5),
      spotsOf(10, () => 0.2, 0),
    );
    expect(gain).toEqual([1, 1, 1]);
  });
});
