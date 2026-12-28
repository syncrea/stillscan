/** Test helper: many different simulated scenes with known corners. */
import type { Frame, Quad } from '@stillscan/core';
import {
  createBurst,
  createDocument,
  createRandom,
  DOCUMENT_KINDS,
  drawDocument,
  SURFACES,
  type BurstOptions,
  type Surface,
} from '@stillscan/testing';

const IMAGE_SIZE = { width: 360, height: 640 };
/** Share of the picture that stays free around the page. */
const MARGIN = 0.02;

export interface Scene {
  readonly surface: Surface;
  /** Missing in a scene without a page. */
  readonly truth?: Quad;
  /** Yours to close. */
  readonly frame: Frame;
}

const isInside = (quad: Quad): boolean =>
  Object.values(quad).every(
    ({ x, y }) =>
      x > IMAGE_SIZE.width * MARGIN &&
      x < IMAGE_SIZE.width * (1 - MARGIN) &&
      y > IMAGE_SIZE.height * MARGIN &&
      y < IMAGE_SIZE.height * (1 - MARGIN),
  );

/**
 * One scene per seed: any document on any surface, near or far, tilted up to
 * 25 and turned up to 20 degrees, from bright to dim, all corners in view.
 */
export const createScene = (seed: number, hasPage: boolean): Scene => {
  const random = createRandom(seed);
  const surface = SURFACES[seed % SURFACES.length];
  const base: BurstOptions = {
    seed,
    imageSize: IMAGE_SIZE,
    surface,
    frameCount: 1,
    brightness: random.between(0.15, 1),
    noise: random.between(0.5, 2.5),
    falloff: random.between(0, 0.4),
  };
  if (!hasPage) {
    return { surface, frame: createBurst(base).frame(0) };
  }
  const document = createDocument(random.pick(DOCUMENT_KINDS), seed);
  const page = { image: drawDocument(document, 3), size: document.size };
  for (;;) {
    const burst = createBurst({
      ...base,
      page,
      coverage: random.between(0.5, 0.95),
      tilt: { x: random.between(-25, 25), y: random.between(-25, 25) },
      turn: random.between(-20, 20),
      shift: { x: random.between(-0.15, 0.15), y: random.between(-0.15, 0.15) },
    });
    const { quad } = burst.truth[0];
    if (quad && isInside(quad)) {
      return { surface, truth: quad, frame: burst.frame(0) };
    }
  }
};
