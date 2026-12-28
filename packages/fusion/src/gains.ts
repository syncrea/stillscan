/** Factors for red, green and blue that bring a frame to the brightness of the reference. */
export type Gain = readonly [number, number, number];

export const NO_GAIN: Gain = [1, 1, 1];

/** Share of the spots that the frame must show to be compared at all. */
const MIN_COVERAGE = 0.05;
/** Values darker than this say little about a factor. */
const MIN_VALUE = 0.08;

/**
 * Works out how much brighter or darker a frame is than the picture so far.
 * Cameras adjust the exposure all the time, and without this a slightly
 * darker frame would look like a shadow.
 *
 * It takes the median over many spots, so a finger over a part of the page
 * does not matter.
 *
 * @param picture - RGBA per spot. Alpha does not matter.
 * @param frame - The same spots in the frame. Alpha is 0 where it shows nothing.
 */
export const estimateGain = (
  picture: ArrayLike<number>,
  frame: ArrayLike<number>,
): Gain => {
  const gainOf = (channel: number): number => {
    const ratios: number[] = [];
    for (let i = 0; i < picture.length; i += 4) {
      const [wanted, value] = [picture[i + channel], frame[i + channel]];
      if (frame[i + 3] > 0.99 && wanted > MIN_VALUE && value > 0) {
        ratios.push(wanted / value);
      }
    }
    if (ratios.length < (picture.length / 4) * MIN_COVERAGE) {
      return 1;
    }
    ratios.sort((a, b) => a - b);
    return Math.min(Math.max(ratios[ratios.length >> 1], 0.5), 2);
  };
  return [gainOf(0), gainOf(1), gainOf(2)];
};
