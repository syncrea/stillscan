/** What is known about the noise after a frame was added. */
export interface NoiseState {
  readonly frameCount: number;
  /** Variance of the noise in the picture so far. */
  readonly variance: number;
}

/**
 * Follows the noise in a running mean, from how much each new frame differs
 * from it. On blank paper that difference is the noise of both.
 *
 * It rests on the frames having independent noise. What all frames share,
 * such as paper grain, never shows up in it, and stacking cannot remove it.
 *
 * @param difference - Mean squared difference between the frame and the mean
 *   that already contains it.
 */
export const updateNoise = (
  previous: NoiseState | undefined,
  difference: number,
): NoiseState => {
  const frameCount = (previous?.frameCount ?? 1) + 1;
  // Undo that the mean already moved towards the frame.
  const total = difference * (frameCount / (frameCount - 1)) ** 2;
  if (!previous) {
    // The mean of two has a quarter of both their variances.
    return { frameCount, variance: total / 4 };
  }
  const own = Math.max(total - previous.variance, total * 0.3);
  return {
    frameCount,
    variance:
      ((frameCount - 1) ** 2 * previous.variance + own) / frameCount ** 2,
  };
};
