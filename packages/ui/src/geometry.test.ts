import type { Quad } from '@syncrea/stillscan';
import { chooseFit, moveCorner, placePicture, toBox } from './geometry';

const quad: Quad = {
  topLeft: { x: 100, y: 100 },
  topRight: { x: 900, y: 100 },
  bottomRight: { x: 900, y: 1500 },
  bottomLeft: { x: 100, y: 1500 },
};
const size = { width: 1000, height: 1600 };

describe('moveCorner', () => {
  it('keeps a corner inside the picture', () => {
    const moved = moveCorner(quad, 'topLeft', { x: -50, y: 40 }, size);
    expect(moved.topLeft).toEqual({ x: 0, y: 40 });
  });

  it.each([
    ['across the opposite side', { x: 950, y: 1550 }],
    ['onto its neighbour', { x: 900, y: 100 }],
    ['into a dent', { x: 600, y: 900 }],
  ])('refuses to move a corner %s', (_, to) => {
    expect(moveCorner(quad, 'topLeft', to, size)).toBe(quad);
  });
});

describe('live picture', () => {
  const portrait = { width: 2160, height: 3840 };

  it('fills a phone but shows everything in a very different box', () => {
    expect(chooseFit(portrait, { width: 390, height: 732 })).toBe('cover');
    expect(chooseFit(portrait, { width: 1000, height: 600 })).toBe('contain');
  });

  it('maps picture positions to where CSS shows them', () => {
    const placement = placePicture(
      { width: 100, height: 200 },
      { width: 100, height: 100 },
      'cover',
    );
    expect(toBox({ x: 50, y: 100 }, placement)).toEqual({ x: 50, y: 50 });
    expect(toBox({ x: 0, y: 0 }, placement)).toEqual({ x: 0, y: -50 });
  });
});
