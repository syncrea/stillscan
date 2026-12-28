const floatView = new Float32Array(1);
const bitView = new Uint32Array(floatView.buffer);

/** Bits of the half float closest to a number, ties to even. Beyond 65504 it becomes infinity. */
export const toHalfFloat = (value: number): number => {
  floatView[0] = value;
  const bits = bitView[0];
  const sign = (bits >>> 16) & 0x8000;
  const magnitude = bits & 0x7fffffff;
  if (magnitude > 0x7f800000) {
    return sign | 0x7e00; // NaN
  }
  if (magnitude >= 0x477ff000) {
    return sign | 0x7c00; // Too large
  }
  if (magnitude < 0x38800000) {
    // Below the smallest normal half: count in steps of 2^-24.
    const steps = Math.abs(floatView[0]) * 2 ** 24;
    const floor = Math.floor(steps);
    const rest = steps - floor;
    const isUp = rest > 0.5 || (rest === 0.5 && floor % 2 === 1);
    return sign | (floor + (isUp ? 1 : 0));
  }
  const half = (magnitude - 0x38000000) >>> 13;
  const rest = magnitude & 0x1fff;
  const isUp = rest > 0x1000 || (rest === 0x1000 && (half & 1) === 1);
  return sign | (half + (isUp ? 1 : 0));
};

/** The number a half float stands for. */
export const fromHalfFloat = (bits: number): number => {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >>> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  if (exponent === 0x1f) {
    return fraction ? NaN : sign * Infinity;
  }
  return exponent === 0
    ? sign * fraction * 2 ** -24
    : sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
};
