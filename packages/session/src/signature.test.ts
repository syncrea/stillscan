import type { Quad } from '@stillscan/core';
import { DEFAULT_SESSION_SETTINGS } from './settings';
import { createPageSignature, signatureDistance } from './signature';

type Paint = (u: number, v: number) => number;

const SIZE = { width: 180, height: 320 };
const QUAD: Quad = {
  topLeft: { x: 20, y: 40 },
  topRight: { x: 160, y: 40 },
  bottomRight: { x: 160, y: 240 },
  bottomLeft: { x: 20, y: 240 },
};
const { signatureChange } = DEFAULT_SESSION_SETTINGS.autoCapture;

/** An upright page on a dark desk; `paint` gives the paper's brightness at 0 to 1. */
const picture = (paint: Paint, light: Paint = () => 1) => {
  const data = new Uint8ClampedArray(SIZE.width * SIZE.height * 4);
  for (let y = 0; y < SIZE.height; y++) {
    for (let x = 0; x < SIZE.width; x++) {
      const [u, v] = [(x + 0.5 - 20) / 140, (y + 0.5 - 40) / 200];
      const isPaper = u > 0 && u < 1 && v > 0 && v < 1;
      const value = 255 * light(u, v) * (isPaper ? paint(u, v) : 0.2);
      data.fill(value, (y * SIZE.width + x) * 4);
    }
  }
  return { format: 'rgba8' as const, ...SIZE, data };
};

const signature = (paint: Paint, light?: Paint, quad = QUAD) =>
  createPageSignature(picture(paint, light), quad) ?? [];

/** Paragraphs: grey areas on white paper. */
const letter: Paint = (u, v) =>
  (u > 0.1 && u < 0.45 && v > 0.1 && v < 0.2) ||
  (u > 0.1 && u < 0.9 && v > 0.35 && v < 0.6) ||
  (u > 0.1 && u < 0.7 && v > 0.65 && v < 0.75)
    ? 0.65
    : 0.95;
const table: Paint = (u, v) =>
  (v > 0.05 && v < 0.12) || (v > 0.3 && v < 0.85 && u % 0.3 > 0.15)
    ? 0.65
    : 0.95;

describe('page signatures', () => {
  it('recognises the same page in dim and uneven light', () => {
    const falling: Paint = (u, v) => 0.5 - 0.15 * u - 0.1 * v;
    expect(
      signatureDistance(signature(letter), signature(letter, falling)),
    ).toBeLessThan(0.1);
  });

  it('recognises the same page after the phone was turned', () => {
    // The corners are named by where they are, so a turned page starts elsewhere.
    const turned: Quad = {
      topLeft: QUAD.bottomLeft,
      topRight: QUAD.topLeft,
      bottomRight: QUAD.topRight,
      bottomLeft: QUAD.bottomRight,
    };
    expect(
      signatureDistance(
        signature(letter),
        signature(letter, undefined, turned),
      ),
    ).toBeLessThan(0.01);
  });

  it('tells another layout and a covered page apart', () => {
    const covered: Paint = (u, v) => (u > 0.4 && v > 0.5 ? 0.3 : letter(u, v));
    expect(
      signatureDistance(signature(letter), signature(table)),
    ).toBeGreaterThan(signatureChange);
    expect(
      signatureDistance(signature(letter), signature(covered)),
    ).toBeGreaterThan(signatureChange);
  });

  it('sees no difference between two empty pages with noise', () => {
    const noisy =
      (seed: number): Paint =>
      (u, v) =>
        0.95 + 0.02 * Math.sin((u * 911 + v * 1373) * seed);
    expect(
      signatureDistance(signature(noisy(7)), signature(noisy(11))),
    ).toBeLessThan(0.1);
  });

  it('has none for corners on one line', () => {
    const line = { ...QUAD, topRight: { x: 20, y: 100 } };
    const flat = { ...line, bottomRight: { x: 20, y: 200 } };
    expect(createPageSignature(picture(letter), flat)).toBeUndefined();
  });
});
