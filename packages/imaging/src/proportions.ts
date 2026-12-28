import {
  estimateAspectRatio,
  snapAspectRatio,
  succeed,
  type AspectRatioInput,
  type PageProportions,
  type Result,
} from '@stillscan/core';

/**
 * Focal lengths of phone main cameras over the long side of the picture:
 * 23 to 28 mm equivalent, with up to a quarter lost to video stabilisation.
 */
const TYPICAL_FOCAL_LENGTHS = { min: 0.65, max: 1 };

/** Steps between the typical focal lengths that are tried. */
const STEPS = 7;

/**
 * The page's proportions from its corners, snapped to a paper format.
 *
 * When the corners do not reveal the focal length and nobody knows it, the
 * ratio is uncertain, the more the page is tilted. Then every typical lens is
 * tried. If they agree on one paper format, that is it, even if the assumed
 * lens alone misses it. If A4 and Letter are both possible, the computed ratio
 * stays: being a few percent off is better than the wrong paper.
 */
export const measureProportions = (
  input: AspectRatioInput,
): Result<PageProportions, 'invalid-corners'> => {
  const estimate = estimateAspectRatio(input);
  if (!estimate.success) {
    return estimate;
  }
  const { aspectRatio, focalLengthSource } = estimate.value;
  const snapped = snapAspectRatio(aspectRatio);
  if (focalLengthSource !== 'assumed') {
    return succeed(snapped);
  }
  const longSide = Math.max(input.imageSize.width, input.imageSize.height);
  const { min, max } = TYPICAL_FOCAL_LENGTHS;
  const candidates = Array.from({ length: STEPS }, (_, i) => {
    const focalLength = longSide * (min + ((max - min) * i) / (STEPS - 1));
    const tried = estimateAspectRatio({ ...input, focalLength });
    // Only the lens is in question here, so a close match is asked for.
    return tried.success
      ? snapAspectRatio(tried.value.aspectRatio, 0.01)
      : snapped;
  });
  const papers = [snapped, ...candidates].filter(
    ({ format }) => format !== 'custom',
  );
  const formats = new Set(papers.map(({ format }) => format));
  return succeed(
    formats.size === 1 ? papers[0] : { aspectRatio, format: 'custom' },
  );
};
