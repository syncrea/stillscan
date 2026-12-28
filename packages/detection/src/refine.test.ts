import {
  distance,
  homographyBetweenQuads,
  applyHomography,
  quadFromSize,
  quadToPoints,
  type PixelImage,
  type Quad,
} from '@stillscan/core';
import { createRandom } from '@stillscan/testing';
import { refineQuad } from './refine';

const page: Quad = {
  topLeft: { x: 41.3, y: 35.8 },
  topRight: { x: 431.6, y: 29.2 },
  bottomRight: { x: 445.1, y: 600.7 },
  bottomLeft: { x: 33.9, y: 606.4 },
};

/** A page with lines of text and a frame inside, softly drawn, with noise. */
const drawPage = (paper: number, desk: number, noise = 4): PixelImage => {
  const [width, height] = [480, 640];
  const data = new Uint8ClampedArray(width * height * 4);
  const toPage = homographyBetweenQuads(
    page,
    quadFromSize({ width: 1, height: 1 }),
  );
  if (!toPage) {
    throw new Error('no mapping');
  }
  const random = createRandom(1);
  const isInk = (x: number, y: number): boolean =>
    x > 0.1 && x < 0.9 && y > 0.1 && y < 0.9 && Math.floor(y * 80) % 2 === 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = 0; k < 16; k++) {
        const at = applyHomography(toPage, {
          x: x + ((k % 4) + 0.5) / 4,
          y: y + (Math.floor(k / 4) + 0.5) / 4,
        });
        const isInside = at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1;
        sum += isInside ? (isInk(at.x, at.y) ? paper * 0.4 : paper) : desk;
      }
      const value = sum / 16 + random.between(-noise, noise);
      data.set([value, value, value, 255], (y * width + x) * 4);
    }
  }
  return { format: 'rgba8', width, height, data };
};

const farthest = (a: Quad, b: Quad): number => {
  const points = quadToPoints(b);
  return Math.max(...quadToPoints(a).map((p, i) => distance(p, points[i])));
};

/** Corners as a model finds them, a few pixels off in all directions. */
const rough: Quad = {
  topLeft: { x: page.topLeft.x + 3, y: page.topLeft.y - 2 },
  topRight: { x: page.topRight.x - 2, y: page.topRight.y + 4 },
  bottomRight: { x: page.bottomRight.x + 4, y: page.bottomRight.y + 2 },
  bottomLeft: { x: page.bottomLeft.x - 1, y: page.bottomLeft.y - 4 },
};

describe('refineQuad', () => {
  it('moves rough corners onto the edges of the paper', () => {
    expect(farthest(refineQuad(drawPage(235, 60), rough), page)).toBeLessThan(
      0.3,
    );
  });

  it('works when the paper is darker, or hardly brighter than the desk', () => {
    expect(farthest(refineQuad(drawPage(90, 200), rough), page)).toBeLessThan(
      0.3,
    );
    expect(farthest(refineQuad(drawPage(215, 200), rough), page)).toBeLessThan(
      0.6,
    );
  });

  it('leaves the corners alone when there is no edge near them', () => {
    expect(farthest(refineQuad(drawPage(200, 200), rough), rough)).toBeLessThan(
      1e-6,
    );
  });
});
