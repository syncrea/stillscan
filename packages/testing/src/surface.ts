import type { PixelImage } from '@stillscan/core';
import type { Random } from './random';

/** What the page lies on. `clutter` has page-like rectangles that are not the page. */
export type Surface = 'dark-desk' | 'wood' | 'white-table' | 'clutter';

export const SURFACES = [
  'dark-desk',
  'wood',
  'white-table',
  'clutter',
] as const satisfies readonly Surface[];

type Colour = readonly [number, number, number];

const BASE: Readonly<Record<Surface, Colour>> = {
  'dark-desk': [52, 56, 64],
  wood: [148, 104, 66],
  'white-table': [214, 212, 208],
  clutter: [96, 104, 112],
};

/** Smooth random hills between 0 and 1. */
const valueNoise = (random: Random): ((x: number, y: number) => number) => {
  const size = 64;
  const lattice = Float32Array.from({ length: size * size }, random.next);
  const at = (x: number, y: number): number =>
    lattice[(y & (size - 1)) * size + (x & (size - 1))];
  return (x, y) => {
    const [x0, y0] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - x0, y - y0];
    const [sx, sy] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
    const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
    return top + (bottom - top) * sy;
  };
};

/**
 * Paints a square piece of a surface.
 *
 * @param size - Side in pixels.
 */
export const drawSurface = (
  surface: Surface,
  size: number,
  random: Random,
): PixelImage => {
  const coarse = valueNoise(random);
  const fine = valueNoise(random);
  const data = new Uint8ClampedArray(size * size * 4);
  const base = BASE[surface];
  // A card is a rectangle with its own colour: centre, half size, angle.
  const cards =
    surface === 'clutter'
      ? Array.from({ length: 14 }, () => random.between(0, Math.PI)).map(
          (angle) => ({
            x: random.between(0, size),
            y: random.between(0, size),
            w: random.between(size * 0.03, size * 0.12),
            h: random.between(size * 0.03, size * 0.12),
            cos: Math.cos(angle),
            sin: Math.sin(angle),
            colour: [0, 1, 2].map(() => random.between(40, 235)),
          }),
        )
      : [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const grain =
        surface === 'wood'
          ? // Long streaks along x.
            coarse(x / 160, y / 5) * 0.6 + fine(x / 40, y / 1.5) * 0.4
          : coarse(x / 60, y / 60) * 0.6 + fine(x / 1.5, y / 1.5) * 0.4;
      const shade = 0.82 + 0.36 * grain;
      const card = cards.find((c) => {
        const [dx, dy] = [x - c.x, y - c.y];
        return (
          Math.abs(dx * c.cos + dy * c.sin) < c.w &&
          Math.abs(dy * c.cos - dx * c.sin) < c.h
        );
      });
      const colour = card?.colour ?? base;
      const i = (y * size + x) * 4;
      data[i] = colour[0] * shade;
      data[i + 1] = colour[1] * shade;
      data[i + 2] = colour[2] * shade;
      data[i + 3] = 255;
    }
  }
  return { format: 'rgba8', width: size, height: size, data };
};
