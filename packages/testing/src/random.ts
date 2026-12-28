/** A repeatable source of random numbers. */
export interface Random {
  /** Uniform from 0 up to, but not including, 1. */
  readonly next: () => number;
  /** Uniform between two bounds. */
  readonly between: (min: number, max: number) => number;
  /** Whole number, both bounds included. */
  readonly integer: (min: number, max: number) => number;
  /** Normally distributed with mean 0 and deviation 1. */
  readonly normal: () => number;
  readonly pick: <T>(items: readonly T[]) => T;
  /** An independent source, so using one more number here does not change what follows elsewhere. */
  readonly fork: (key: number) => Random;
}

/** Spreads nearby seeds far apart (the finalizer of MurmurHash3). */
const scramble = (value: number): number => {
  let h = value | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};

/** Mulberry32: small, fast, good enough for pictures. */
export const createRandom = (seed: number): Random => {
  const origin = scramble(seed + 0x9e3779b9);
  let state = origin;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (min: number, max: number): number =>
    min + (max - min) * next();
  const integer = (min: number, max: number): number =>
    Math.floor(between(min, max + 1));
  return {
    next,
    between,
    integer,
    normal: () =>
      Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()),
    pick: (items) => items[integer(0, items.length - 1)],
    fork: (key) => createRandom(origin ^ scramble(key + 1)),
  };
};
