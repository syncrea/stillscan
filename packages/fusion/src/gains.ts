/** Factors for red, green and blue that bring a frame to the brightness of the reference. */
export type Gain = readonly [number, number, number];

/** Share of the samples that a frame must cover to be judged at all. */
const MIN_COVERAGE = 0.05;
/** Values darker than this say little about a factor. */
const MIN_VALUE = 0.08;

const median = (values: number[]): number | undefined => {
  const sorted = values.sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};

/**
 * Works out how much brighter or darker each frame is than the reference.
 * Cameras adjust the exposure all the time, and without this a slightly
 * darker frame would look like a shadow.
 *
 * @param samples - RGBA per spot, frame after frame, the reference first.
 *   Alpha is 0 where a frame shows nothing.
 * @param spots - Spots per frame.
 */
export const estimateGains = (
  samples: ArrayLike<number>,
  spots: number,
): readonly Gain[] => {
  const count = samples.length / 4 / spots;
  const valueAt = (frame: number, spot: number, channel: number): number =>
    samples[(frame * spots + spot) * 4 + channel];
  // What most frames show at a spot. A finger covers it in a few only.
  const typical = [0, 1, 2].map((channel) =>
    Array.from({ length: spots }, (_, spot) => {
      const seen = Array.from({ length: count }, (__, frame) => frame)
        .filter((frame) => valueAt(frame, spot, 3) > 0.99)
        .map((frame) => valueAt(frame, spot, channel));
      return median(seen) ?? 0;
    }),
  );
  const levels = Array.from({ length: count }, (_, frame) =>
    typical.map((values, channel) => {
      const ratios = values.flatMap((value, spot) =>
        value > MIN_VALUE && valueAt(frame, spot, 3) > 0.99
          ? [valueAt(frame, spot, channel) / value]
          : [],
      );
      return ratios.length < spots * MIN_COVERAGE ? 1 : (median(ratios) ?? 1);
    }),
  );
  const gainOf = (frame: number, channel: number): number => {
    const gain = levels[0][channel] / levels[frame][channel];
    return Number.isFinite(gain) ? Math.min(Math.max(gain, 0.5), 2) : 1;
  };
  return levels.map((_, frame) => [
    gainOf(frame, 0),
    gainOf(frame, 1),
    gainOf(frame, 2),
  ]);
};
