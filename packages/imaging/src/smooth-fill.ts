import type { Planes } from './regions';

interface Level {
  readonly width: number;
  readonly height: number;
  readonly weights: Float32Array;
  /** Weighted sums, one plane per channel. */
  readonly sums: readonly Float32Array[];
}

const halve = ({ width, height, weights, sums }: Level): Level => {
  const [w, h] = [Math.ceil(width / 2), Math.ceil(height / 2)];
  const shrink = (plane: Float32Array): Float32Array => {
    const small = new Float32Array(w * h);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        small[(y >> 1) * w + (x >> 1)] += plane[y * width + x];
      }
    }
    return small;
  };
  return {
    width: w,
    height: h,
    weights: shrink(weights),
    sums: sums.map(shrink),
  };
};

/** Fills every pixel without weight from the closest known ones, smoothly. */
export const fillGaps = (
  { width, height, channels }: Planes,
  weights: Float32Array,
): Planes => {
  const levels: Level[] = [
    {
      width,
      height,
      weights,
      sums: channels.map((plane) => plane.map((v, i) => v * weights[i])),
    },
  ];
  for (let top = levels[0]; top.width > 1 || top.height > 1;) {
    top = halve(top);
    levels.push(top);
  }
  return levels.reduceRight<Planes>(
    (coarse, level) => ({
      width: level.width,
      height: level.height,
      channels: level.sums.map((sums, c) => {
        const rough = coarse.channels[c];
        const filled = new Float32Array(sums.length);
        for (let y = 0; y < level.height; y++) {
          const v = Math.min(Math.max(y / 2 - 0.25, 0), coarse.height - 1);
          const y0 = Math.floor(v);
          const y1 = Math.min(y0 + 1, coarse.height - 1);
          for (let x = 0; x < level.width; x++) {
            const i = y * level.width + x;
            const weight = level.weights[i];
            const known = Math.min(weight, 1);
            let value = weight > 0 ? (known * sums[i]) / weight : 0;
            if (known < 1) {
              const u = Math.min(Math.max(x / 2 - 0.25, 0), coarse.width - 1);
              const x0 = Math.floor(u);
              const x1 = Math.min(x0 + 1, coarse.width - 1);
              const [fx, fy] = [u - x0, v - y0];
              const [a, b] = [y0 * coarse.width, y1 * coarse.width];
              value +=
                (1 - known) *
                ((rough[a + x0] * (1 - fx) + rough[a + x1] * fx) * (1 - fy) +
                  (rough[b + x0] * (1 - fx) + rough[b + x1] * fx) * fy);
            }
            filled[i] = value;
          }
        }
        return filled;
      }),
    }),
    { width: 1, height: 1, channels: channels.map(() => new Float32Array(1)) },
  );
};

/** Three box blurs, which together are close to a Gaussian of the given deviation. */
export const blur = (
  { width, height, channels }: Planes,
  deviation: number,
): Planes => {
  const radius = Math.round((Math.sqrt(4 * deviation ** 2 + 1) - 1) / 2);
  if (radius < 1) {
    return { width, height, channels };
  }
  const box = (
    source: Float32Array,
    length: number,
    lines: number,
    step: number,
    lineStep: number,
  ): Float32Array => {
    const result = new Float32Array(source.length);
    for (let line = 0; line < lines; line++) {
      const start = line * lineStep;
      const last = length - 1;
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        sum += source[start + Math.min(Math.max(k, 0), last) * step];
      }
      for (let i = 0; i < length; i++) {
        result[start + i * step] = sum / (2 * radius + 1);
        const next = i + radius + 1;
        const previous = i - radius;
        sum +=
          source[start + (next > last ? last : next) * step] -
          source[start + (previous < 0 ? 0 : previous) * step];
      }
    }
    return result;
  };
  return {
    width,
    height,
    channels: channels.map((plane) => {
      let result = plane;
      for (let round = 0; round < 3; round++) {
        result = box(result, width, height, 1, width);
        result = box(result, height, width, width, 1);
      }
      return result;
    }),
  };
};
