import { estimateGains } from './gains';

describe('estimateGains', () => {
  it('brings frames to the reference, despite one that is partly covered', () => {
    const spots = 100;
    const levels = [0.8, 0.88, 0.72, 0.8];
    const samples = levels.flatMap((level, frame) =>
      Array.from({ length: spots }, (_, spot) => {
        const isCovered = frame === 3 && spot < 40;
        const value = (isCovered ? 0.2 : 1) * level * (0.5 + spot / 200);
        return [value, value, value, 1];
      }).flat(),
    );
    const gains = estimateGains(samples, spots);
    levels.forEach((level, i) =>
      gains[i].forEach((gain) => expect(gain).toBeCloseTo(0.8 / level, 5)),
    );
  });

  it('leaves a frame alone that shows almost nothing of the page', () => {
    const samples = [1, 0].flatMap((alpha) =>
      Array.from({ length: 10 }, () => [0.5, 0.5, 0.5, alpha]).flat(),
    );
    expect(estimateGains(samples, 10)[1]).toEqual([1, 1, 1]);
  });
});
