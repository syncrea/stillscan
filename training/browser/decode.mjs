/**
 * The Python decoder (`src/stillscan_training/decode.py`) in JavaScript, step
 * by step. It shows what the SDK's decoder would have to add for this model:
 * `pooledCorners`, for pages turned by about 45 degrees.
 */

const CORNER_THRESHOLD = 0.3;
const PAGE_THRESHOLD = 0.5;
const REACH = 3;
const MIN_SIDE = 0.03;

const highest = (map, size) => {
  let best = 0;
  for (let i = 1; i < size * size; i++) if (map[i] > map[best]) best = i;
  return { row: Math.floor(best / size), column: best % size, peak: map[best] };
};

/** Centre of mass in the pixels around a peak, in shares of the picture. */
const centre = (map, size, { row, column }) => {
  const floor = 0.1 * map[row * size + column];
  let [sum, sumX, sumY] = [0, 0, 0];
  for (
    let y = Math.max(0, row - REACH);
    y <= Math.min(size - 1, row + REACH);
    y++
  )
    for (
      let x = Math.max(0, column - REACH);
      x <= Math.min(size - 1, column + REACH);
      x++
    ) {
      const weight = Math.max(0, map[y * size + x] - floor);
      sum += weight;
      sumX += weight * x;
      sumY += weight * y;
    }
  return sum > 0
    ? [(sumX / sum + 0.5) / size, (sumY / sum + 0.5) / size]
    : [(column + 0.5) / size, (row + 0.5) / size];
};

/** Four separate corners, clockwise around a convex area. */
const isConvex = (corners) =>
  corners.every(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % 4];
    const [cx, cy] = corners[(i + 2) % 4];
    return (
      Math.hypot(bx - ax, by - ay) >= MIN_SIDE &&
      (bx - ax) * (cy - by) - (by - ay) * (cx - bx) > 0
    );
  });

/**
 * Two maps chose the same corner, which happens when two corners could both be
 * the top left one. The peaks of all maps together still show all four.
 */
const pooledCorners = (maps, size) => {
  const all = maps[0].map((_, i) => Math.max(...maps.map((map) => map[i])));
  const left = Float32Array.from(all);
  const found = [];
  for (let n = 0; n < 5; n++) {
    const spot = highest(left, size);
    if (spot.peak < CORNER_THRESHOLD) break;
    found.push(centre(all, size, spot));
    const clear = 2 * REACH;
    for (
      let y = Math.max(0, spot.row - clear);
      y <= Math.min(size - 1, spot.row + clear);
      y++
    )
      for (
        let x = Math.max(0, spot.column - clear);
        x <= Math.min(size - 1, spot.column + clear);
        x++
      )
        left[y * size + x] = 0;
  }
  if (found.length !== 4) return undefined;
  const cx = found.reduce((sum, [x]) => sum + x, 0) / 4;
  const cy = found.reduce((sum, [, y]) => sum + y, 0) / 4;
  const sorted = found.sort(
    (a, b) =>
      Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx),
  );
  const sums = sorted.map(([x, y]) => x + y);
  const first = sums.indexOf(Math.min(...sums));
  const corners = [...sorted.slice(first), ...sorted.slice(0, first)];
  return isConvex(corners) ? corners : undefined;
};

/** Corners in shares of the picture, or nothing. `data` is 4 x size x size. */
export const decode = (data, size, page) => {
  const maps = [0, 1, 2, 3].map((i) =>
    data.subarray(i * size * size, (i + 1) * size * size),
  );
  const spots = maps.map((map) => highest(map, size));
  if (
    page < PAGE_THRESHOLD ||
    spots.some(({ peak }) => peak < CORNER_THRESHOLD)
  )
    return undefined;
  const corners = maps.map((map, i) => centre(map, size, spots[i]));
  return isConvex(corners) ? corners : pooledCorners(maps, size);
};
