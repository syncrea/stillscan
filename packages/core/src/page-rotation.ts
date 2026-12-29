import type { Size } from './geometry';
import type { PageProportions } from './page-size';

// Not the `turn` of a `FrameContent`: that one makes a camera frame upright
// before anything else happens to it. Frames are turned, pages are rotated.
/**
 * Degrees by which a page is rotated clockwise for the exported image. 0 is
 * the page as it was straightened.
 */
export type PageRotation = 0 | 90 | 180 | 270;

const PAGE_ROTATIONS: readonly PageRotation[] = [0, 90, 180, 270];

/** What changes about a page's image when it is rotated. */
interface PageShape {
  readonly size: Size;
  readonly proportions: PageProportions;
}

/** The rotation that a value stands for, or nothing when it is none. */
export const toPageRotation = (value: unknown): PageRotation | undefined =>
  // The number from the list, because -0 is equal to 0 but not the same.
  PAGE_ROTATIONS.find((rotation) => rotation === value);

const isOnItsSide = (rotation: PageRotation): boolean =>
  rotation === 90 || rotation === 270;

/** The size of a picture after it was rotated. */
export const rotateSize = (
  { width, height }: Size,
  rotation: PageRotation,
): Size =>
  isOnItsSide(rotation) ? { width: height, height: width } : { width, height };

/** Size and proportions of a page's image after it was rotated. */
export const rotatePageShape = (
  { size, proportions }: PageShape,
  rotation: PageRotation,
): PageShape => ({
  size: rotateSize(size, rotation),
  proportions: isOnItsSide(rotation)
    ? { ...proportions, aspectRatio: 1 / proportions.aspectRatio }
    : proportions,
});
