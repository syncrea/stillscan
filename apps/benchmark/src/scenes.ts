import type { Size } from '@stillscan/core';
import {
  createRandom,
  DOCUMENT_KINDS,
  SURFACES,
  type BurstOptions,
  type DocumentKind,
} from '@stillscan/testing';

/** A simulated scene as plain data, so that several workers can draw its frames. */
export interface SceneOptions extends Omit<BurstOptions, 'page'> {
  readonly document?: DocumentKind;
  /** Pixels per millimetre of the drawn document. */
  readonly documentScale: number;
}

export type Condition = 'good light' | 'dim light' | 'shaky hand';

const CONDITIONS: Readonly<Record<Condition, Partial<BurstOptions>>> = {
  'good light': { brightness: 1, noise: 1, exposureTime: 1 / 100 },
  // An evening lamp: a tenth of the light, a longer exposure and three times the noise.
  'dim light': { brightness: 0.12, noise: 3, exposureTime: 1 / 30 },
  // Indoors by day, with three times the usual tremor.
  'shaky hand': {
    brightness: 0.5,
    noise: 1.5,
    exposureTime: 1 / 60,
    tremor: 0.3,
  },
};

/** A page held in front of the camera, a little tilted, for a capture. */
export const captureScene = (
  document: DocumentKind,
  condition: Condition,
  imageSize: Size,
  seed: number,
  frameCount: number,
): SceneOptions => {
  const random = createRandom(seed);
  return {
    tremor: 0.1,
    ...CONDITIONS[condition],
    seed,
    document,
    documentScale: Math.max(imageSize.width, imageSize.height) > 3000 ? 14 : 8,
    imageSize,
    frameCount,
    surface: 'dark-desk',
    coverage: 0.85,
    tilt: { x: random.between(-12, 12), y: random.between(-12, 12) },
    turn: random.between(-4, 4),
  };
};

/** Any page on any surface, near or far, up to 25 degrees tilted, from bright to dim. */
export const detectionScene = (
  seed: number,
  hasPage: boolean,
): SceneOptions => {
  const random = createRandom(seed + 5000);
  return {
    seed,
    imageSize: { width: 720, height: 960 },
    documentScale: 4,
    frameCount: 1,
    surface: SURFACES[seed % SURFACES.length],
    brightness: random.between(0.15, 1),
    noise: random.between(0.5, 2.5),
    falloff: random.between(0, 0.4),
    ...(hasPage && {
      document: DOCUMENT_KINDS[Math.floor(seed / 4) % DOCUMENT_KINDS.length],
      coverage: random.between(0.5, 0.85),
      tilt: { x: random.between(-25, 25), y: random.between(-25, 25) },
      turn: random.between(-15, 15),
      shift: { x: random.between(-0.05, 0.05), y: random.between(-0.05, 0.05) },
    }),
  };
};
