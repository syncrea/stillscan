import type { Quad } from '@stillscan/core';
import {
  createBurst,
  createDocument,
  drawPatternPage,
} from '@stillscan/testing';
import { createLens } from './lens';

describe('the lens', () => {
  const imageSize = { width: 1080, height: 1440 };
  const document = createDocument('form', 1);
  const page = { image: drawPatternPage(document, 1), size: document.size };
  const viewFrom = (
    x: number,
    y: number,
  ): { readonly quad: Quad; readonly focalLength: number } => {
    const { truth, focalLength } = createBurst({
      seed: 1,
      imageSize,
      page,
      frameCount: 1,
      tilt: { x, y },
      turn: 5,
    });
    const { quad } = truth[0];
    if (!quad) {
      throw new Error('no page');
    }
    return { quad, focalLength };
  };

  it('is unknown until pages were seen from the side', () => {
    const lens = createLens();
    expect(lens.focalLength(imageSize)).toBeUndefined();
    lens.add(viewFrom(0, 0).quad, imageSize);
    expect(lens.focalLength(imageSize)).toBeUndefined();
  });

  it('is learned from tilted pages', () => {
    const lens = createLens();
    const tilts = [
      [25, 25],
      [-25, 22],
      [28, -20],
      [-20, -28],
      [15, 30],
      [30, 15],
      [-30, 28],
      [26, -30],
    ] as const;
    tilts.forEach(([x, y]) => lens.add(viewFrom(x, y).quad, imageSize));
    const truth = viewFrom(0, 0).focalLength;
    const found = lens.focalLength(imageSize) ?? 0;
    expect(Math.abs(found / truth - 1)).toBeLessThan(0.05);
  });
}, 60_000);
