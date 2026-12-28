/** Width and height in pixels. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * A position in an image, in pixels. The origin is the outer corner of the
 * top-left pixel, x grows to the right and y downwards. The centre of the
 * first pixel is therefore (0.5, 0.5), which is also what `gl_FragCoord` uses.
 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** An axis-aligned area of an image, in pixels. */
export interface Rect extends Size {
  /** Pixels from the left edge of the image. */
  readonly x: number;
  /** Pixels from its upper edge. */
  readonly y: number;
}

/** Euclidean distance between two points. */
export const distance = (a: Point, b: Point): number =>
  Math.hypot(a.x - b.x, a.y - b.y);
