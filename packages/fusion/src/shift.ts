import type { Point, Rect } from '@stillscan/core';
import type { Luma } from './luma';
import type { Pyramid } from './pyramid';

/** Largest shift to look for, as a share of the picture. */
const REACH = 0.25;

/** How well two pictures match when the second is shifted, -1 to 1 (normalised correlation). */
const similarity = (
  a: Luma,
  b: Luma,
  area: Rect,
  dx: number,
  dy: number,
): number => {
  const left = Math.max(area.x, -dx, 0);
  const top = Math.max(area.y, -dy, 0);
  const right = Math.min(area.x + area.width, a.width, b.width - dx);
  const bottom = Math.min(area.y + area.height, a.height, b.height - dy);
  const count = (right - left) * (bottom - top);
  // A thin strip can match by chance.
  if (
    right <= left ||
    bottom <= top ||
    count < 0.4 * area.width * area.height
  ) {
    return -1;
  }
  let [sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0];
  for (let y = top; y < bottom; y++) {
    let i = y * a.width + left;
    let j = (y + dy) * b.width + left + dx;
    for (let x = left; x < right; x++, i++, j++) {
      const va = a.data[i];
      const vb = b.data[j];
      sa += va;
      sb += vb;
      saa += va * va;
      sbb += vb * vb;
      sab += va * vb;
    }
  }
  const spread = (saa - (sa * sa) / count) * (sbb - (sb * sb) / count);
  return spread > 0 ? (sab - (sa * sb) / count) / Math.sqrt(spread) : -1;
};

/**
 * Finds roughly how far a frame moved, by trying all shifts of a thumbnail.
 * Tracking alone would lose the page after a larger move, or lock on to the
 * wrong line of a table.
 *
 * @param area - The page in the reference, in pixels of level 0.
 * @returns The shift in pixels of level 0.
 */
export const estimateShift = (
  reference: Pyramid,
  frame: Pyramid,
  area: Rect,
): Point => {
  const top = Math.min(reference.length, frame.length) - 1;
  const areaAt = (level: number): Rect => {
    const scale = 2 ** level;
    const x = Math.max(Math.floor(area.x / scale), 0);
    const y = Math.max(Math.floor(area.y / scale), 0);
    return {
      x,
      y,
      width: Math.ceil((area.x + area.width) / scale) - x,
      height: Math.ceil((area.y + area.height) / scale) - y,
    };
  };
  let best = { x: 0, y: 0 };
  const search = (level: number, reachX: number, reachY: number): void => {
    const [a, b, part] = [reference[level], frame[level], areaAt(level)];
    const centre = best;
    // Standing still wins a tie: a blank page looks the same everywhere.
    let bestScore = similarity(a, b, part, centre.x, centre.y) + 0.005;
    for (let dy = centre.y - reachY; dy <= centre.y + reachY; dy++) {
      for (let dx = centre.x - reachX; dx <= centre.x + reachX; dx++) {
        const score = similarity(a, b, part, dx, dy);
        if (score > bestScore) {
          bestScore = score;
          best = { x: dx, y: dy };
        }
      }
    }
  };
  const { width, height } = reference[top];
  search(top, Math.ceil(width * REACH), Math.ceil(height * REACH));
  if (top > 0) {
    best = { x: best.x * 2, y: best.y * 2 };
    search(top - 1, 1, 1);
  }
  const scale = 2 ** Math.max(top - 1, 0);
  return { x: best.x * scale, y: best.y * scale };
};
