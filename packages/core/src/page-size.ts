import { distance, type Size } from './geometry';
import {
  applyHomographyToQuad,
  homographyBetweenQuads,
  translation,
} from './homography';
import { quadFromSize, validateQuad, type Quad } from './quad';
import { fail, succeed, type Result } from './result';

/**
 * Paper formats that can be told apart by their proportions. A4 and A5 share
 * theirs (1 : sqrt 2), so a picture cannot say which of the two it shows.
 */
export type PaperFormat = 'a-series' | 'letter';

/** Where the focal length behind a ratio came from, best first. */
export type FocalLengthSource = 'known' | 'estimated' | 'assumed';

/** The proportions of a page. `aspectRatio` is width divided by height as the page lies in the image. */
export interface PageProportions {
  readonly aspectRatio: number;
  /** The paper format the ratio was snapped to, or `custom`. */
  readonly format: PaperFormat | 'custom';
}

export interface AspectRatioInput {
  /** Corners in the coordinates of the full, uncropped picture. */
  readonly quad: Quad;
  /** Size of the full, uncropped picture. Its centre is taken as the optical axis. */
  readonly imageSize: Size;
  /** Focal length in pixels of that picture, if known. */
  readonly focalLength?: number;
}

export interface AspectRatioEstimate {
  readonly aspectRatio: number;
  readonly focalLength: number;
  readonly focalLengthSource: FocalLengthSource;
}

/** Long side divided by short side. */
const PAPER_RATIOS: readonly (readonly [PaperFormat, number])[] = [
  ['a-series', Math.SQRT2],
  ['letter', 11 / 8.5],
];

/** Below the midpoint between A4 and Letter (4.5 %), so a page can never match both. */
const SNAP_TOLERANCE = 0.04;

/**
 * Focal length over long side, for a phone's main camera in video mode. An
 * assumption (about 26 mm equivalent plus some video crop), not a measurement.
 */
const ASSUMED_FOCAL_LENGTH = 0.8;

/** Estimates outside this range (over the long side) are noise, not lenses. */
const PLAUSIBLE_FOCAL_LENGTH = { min: 0.45, max: 2.5 };

/** Both sides have to converge this much before their vanishing points say anything about the lens. */
const MIN_CONVERGENCE = 0.04;

/**
 * The true width : height of a flat page from its four corners.
 *
 * Two sides of a page are perpendicular, which ties the focal length to the
 * corners (Zhang and He, "Whiteboard scanning and image enhancement"). When
 * the page is tilted over one axis only or seen from straight above, the
 * corners do not reveal the focal length and a typical one is assumed; the
 * less tilt there is, the less it matters. With a lens 16 % off, a page tilted
 * 35 degrees over one axis comes out 5 % wrong, which is more than the
 * distance to the next paper format allows. A focal length estimated from an
 * earlier frame of the same camera is therefore worth passing in.
 */
export const estimateAspectRatio = ({
  quad,
  imageSize,
  focalLength,
}: AspectRatioInput): Result<AspectRatioEstimate, 'invalid-corners'> => {
  const valid = validateQuad(quad);
  if (!valid.success) {
    return valid;
  }
  const centred = applyHomographyToQuad(
    translation(-imageSize.width / 2, -imageSize.height / 2),
    quad,
  );
  const h = homographyBetweenQuads(
    quadFromSize({ width: 1, height: 1 }),
    centred,
  );
  if (!h) {
    return fail('invalid-corners', 'no homography');
  }
  // Images of the page's horizontal and vertical direction, up to the lens.
  // Scaled so that the page's centre has depth 1.
  const depth = h[8] + (h[6] + h[7]) / 2;
  const [ax, ay, az] = [h[0] / depth, h[3] / depth, h[6] / depth];
  const [bx, by, bz] = [h[1] / depth, h[4] / depth, h[7] / depth];
  const longSide = Math.max(imageSize.width, imageSize.height);
  const estimated = Math.sqrt(-(ax * bx + ay * by) / (az * bz));
  const canEstimate =
    Math.min(Math.abs(az), Math.abs(bz)) >= MIN_CONVERGENCE &&
    estimated >= PLAUSIBLE_FOCAL_LENGTH.min * longSide &&
    estimated <= PLAUSIBLE_FOCAL_LENGTH.max * longSide;
  const [focal, source]: readonly [number, FocalLengthSource] =
    focalLength !== undefined
      ? [focalLength, 'known']
      : canEstimate
        ? [estimated, 'estimated']
        : [ASSUMED_FOCAL_LENGTH * longSide, 'assumed'];
  const width = Math.hypot(ax / focal, ay / focal, az);
  const height = Math.hypot(bx / focal, by / focal, bz);
  return succeed({
    aspectRatio: width / height,
    focalLength: focal,
    focalLengthSource: source,
  });
};

/** Snaps a ratio to A4/A5 or Letter, upright or sideways, when it is close. Otherwise it stays. */
export const snapAspectRatio = (
  aspectRatio: number,
  tolerance = SNAP_TOLERANCE,
): PageProportions => {
  const isLandscape = aspectRatio > 1;
  const ratio = isLandscape ? aspectRatio : 1 / aspectRatio;
  const deviation = (paper: number): number => Math.abs(ratio / paper - 1);
  const [format, paperRatio] = PAPER_RATIOS.reduce((best, candidate) =>
    deviation(candidate[1]) < deviation(best[1]) ? candidate : best,
  );
  return deviation(paperRatio) <= tolerance
    ? { aspectRatio: isLandscape ? paperRatio : 1 / paperRatio, format }
    : { aspectRatio, format: 'custom' };
};

/**
 * Output size for a straightened page: the given proportions at the
 * resolution of the longest side in the picture, so no detail is lost.
 */
export const pageOutputSize = (quad: Quad, aspectRatio: number): Size => {
  const across = Math.max(
    distance(quad.topLeft, quad.topRight),
    distance(quad.bottomLeft, quad.bottomRight),
  );
  const down = Math.max(
    distance(quad.topLeft, quad.bottomLeft),
    distance(quad.topRight, quad.bottomRight),
  );
  const width = Math.max(across, down * aspectRatio);
  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(width / aspectRatio)),
  };
};
