import type { Point, Quad, Size } from './perspective.ts';

/** The fictional sheet, in CSS pixels before it is laid onto a quad. */
export const SHEET_SIZE: Size = { width: 420, height: 594 };

/** One outline of a frame that was still moving. */
export interface ShakyOutline {
  readonly quad: Quad;
  readonly opacity: number;
  /** Offsets it passes through before it settles, largest first. */
  readonly shake: readonly Point[];
}

export interface ShakyOutlineOptions {
  readonly count: number;
  /** How far the first outline may lie off the page, in pixels. */
  readonly amplitude: number;
  readonly seed: number;
}

export interface SceneDefinition {
  readonly size: Size;
  readonly quad: Quad;
  readonly outlines: ShakyOutlineOptions;
}

/** The hero: a page on the desk, held at an angle. */
export const HERO_SCENE: SceneDefinition = {
  size: { width: 560, height: 660 },
  quad: [
    { x: 92, y: 96 },
    { x: 452, y: 54 },
    { x: 520, y: 560 },
    { x: 60, y: 604 },
  ],
  outlines: { count: 9, amplitude: 70, seed: 7 },
};

/** The same page inside a phone, for the component examples. */
export const PHONE_SCENE: SceneDefinition = {
  size: { width: 218, height: 456 },
  quad: [
    { x: 34, y: 92 },
    { x: 182, y: 82 },
    { x: 200, y: 318 },
    { x: 22, y: 330 },
  ],
  outlines: { count: 4, amplitude: 16, seed: 23 },
};

/**
 * Repeatable random numbers between -0.5 and 0.5 (Park-Miller), so every build
 * draws the same picture.
 */
export const createRandom = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647 - 0.5;
  };
};

const round = (value: number): number => Math.round(value * 10) / 10;

const jitter = (quad: Quad, amplitude: number, random: () => number): Quad => {
  const dx = random() * amplitude;
  const dy = random() * amplitude;
  const move = ({ x, y }: Point): Point => ({
    x: round(x + dx + random() * amplitude * 0.5),
    y: round(y + dy + random() * amplitude * 0.5),
  });
  return [move(quad[0]), move(quad[1]), move(quad[2]), move(quad[3])];
};

/** Share of the amplitude left at each step of the settling motion. */
const SHAKE_DECAY = [1.5, 1.1, 0.7, 0.35] as const;

/** The outlines around a page, closing in on it from first to last. */
export const createShakyOutlines = (
  quad: Quad,
  { count, amplitude, seed }: ShakyOutlineOptions,
): readonly ShakyOutline[] => {
  const random = createRandom(seed);
  const shakeRandom = createRandom(seed + 1);
  return Array.from({ length: count }, (_, index) => ({
    quad: jitter(quad, amplitude * (1 - index / (count + 2)), random),
    opacity: Math.min(1, 0.25 + index * 0.08),
    shake: SHAKE_DECAY.map((share) => ({
      x: round(shakeRandom() * amplitude * share),
      y: round(shakeRandom() * amplitude * share),
    })),
  }));
};

/** The `points` attribute of an SVG polygon. */
export const toPoints = (quad: Quad): string =>
  quad.map(({ x, y }) => `${x},${y}`).join(' ');
