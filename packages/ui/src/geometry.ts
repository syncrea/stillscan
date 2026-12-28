import type { Point, Quad, Size } from '@syncrea/stillscan';

/** Clockwise from the top left, the order in which a page is drawn. */
export const CORNERS = [
  'topLeft',
  'topRight',
  'bottomRight',
  'bottomLeft',
] as const satisfies readonly (keyof Quad)[];

export type Corner = (typeof CORNERS)[number];

export const quadPoints = (quad: Quad): readonly Point[] =>
  CORNERS.map((corner) => quad[corner]);

export const mapQuad = (
  quad: Quad,
  map: (point: Point, corner: Corner) => Point,
): Quad => ({
  topLeft: map(quad.topLeft, 'topLeft'),
  topRight: map(quad.topRight, 'topRight'),
  bottomRight: map(quad.bottomRight, 'bottomRight'),
  bottomLeft: map(quad.bottomLeft, 'bottomLeft'),
});

/** How a picture lies in a box: scaled and moved, never stretched. */
export interface Placement {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

export type Fit = 'cover' | 'contain';

/** Shares of the picture that may be cut off before the whole picture is shown with bars instead. */
const MAX_CROP = 0.2;

/**
 * A live picture fills its box as long as little is lost. Hiding more would
 * make people miss that a page is cut off, or that it is not.
 */
export const chooseFit = (picture: Size, box: Size): Fit => {
  const ratio =
    (picture.width * box.height) / (picture.height * box.width || 1);
  return Math.min(ratio, 1 / ratio) >= 1 - MAX_CROP ? 'cover' : 'contain';
};

/** Same maths as CSS `object-fit`, centred. */
export const placePicture = (picture: Size, box: Size, fit: Fit): Placement => {
  const across = box.width / picture.width;
  const down = box.height / picture.height;
  const scale =
    fit === 'cover' ? Math.max(across, down) : Math.min(across, down);
  return {
    scale,
    x: (box.width - picture.width * scale) / 2,
    y: (box.height - picture.height * scale) / 2,
  };
};

export const toBox = ({ x, y }: Point, placement: Placement): Point => ({
  x: placement.x + x * placement.scale,
  y: placement.y + y * placement.scale,
});

/** Moves every corner a share of the way, 0 to 1. */
export const approachQuad = (from: Quad, to: Quad, share: number): Quad =>
  mapQuad(from, (point, corner) => ({
    x: point.x + (to[corner].x - point.x) * share,
    y: point.y + (to[corner].y - point.y) * share,
  }));

export const largestStep = (a: Quad, b: Quad): number =>
  Math.max(
    ...CORNERS.map((corner) =>
      Math.hypot(a[corner].x - b[corner].x, a[corner].y - b[corner].y),
    ),
  );

/** Below this sine of a corner's angle, three corners are nearly on one line. */
const MIN_BEND = 0.05;

/** Whether the corners can be a page: clockwise, no dent, nothing crossing. */
export const isPageShape = (quad: Quad): boolean => {
  const points = quadPoints(quad);
  return points.every((point, i) => {
    const before = points[(i + 3) % 4];
    const after = points[(i + 1) % 4];
    const [ax, ay] = [point.x - before.x, point.y - before.y];
    const [bx, by] = [after.x - point.x, after.y - point.y];
    const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by);
    return lengths > 0 && (ax * by - ay * bx) / lengths > MIN_BEND;
  });
};

const clamp = (value: number, max: number): number =>
  Math.min(max, Math.max(0, value));

/** Moves one corner inside the picture. Stays put where the page would become impossible. */
export const moveCorner = (
  quad: Quad,
  corner: Corner,
  to: Point,
  { width, height }: Size,
): Quad => {
  const moved = {
    ...quad,
    [corner]: { x: clamp(to.x, width), y: clamp(to.y, height) },
  };
  return isPageShape(moved) ? moved : quad;
};
