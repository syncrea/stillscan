import { distance, quadToPoints, type Quad, type Size } from '@stillscan/core';
import {
  estimateFocalLength,
  MIN_FOCAL_LENGTH_CONFIDENCE,
} from '@stillscan/imaging';

/** Views that are remembered. More would hardly add anything. */
const MAX_VIEWS = 24;

/** A view that differs less from the last one, as a share of the long side, repeats its errors. */
const MIN_CHANGE = 0.02;

/** Typical error of a detected corner as a share of the long side, measured on simulated pictures. */
const CORNER_NOISE = 0.003;

/** Learns the camera's focal length from how pages looked so far. */
export interface Lens {
  readonly add: (quad: Quad, imageSize: Size) => void;
  /** In pixels of a picture of this size, once it is certain enough to be of use. */
  readonly focalLength: (imageSize: Size) => number | undefined;
}

/** One camera has one lens: make a new one after switching. */
export const createLens = (): Lens => {
  let views: readonly { readonly quad: Quad; readonly imageSize: Size }[] = [];
  return {
    add: (quad, imageSize) => {
      const last = views[views.length - 1];
      const others = last && quadToPoints(last.quad);
      const change = others
        ? Math.max(
            ...quadToPoints(quad).map((p, i) => distance(p, others[i])),
          ) / Math.max(imageSize.width, imageSize.height)
        : Infinity;
      if (change >= MIN_CHANGE) {
        views = [...views, { quad, imageSize }].slice(-MAX_VIEWS);
      }
    },
    focalLength: (imageSize) => {
      const estimate = estimateFocalLength({
        views,
        imageSize,
        cornerNoise: CORNER_NOISE,
      });
      return estimate && estimate.confidence >= MIN_FOCAL_LENGTH_CONFIDENCE
        ? estimate.focalLength
        : undefined;
    },
  };
};
