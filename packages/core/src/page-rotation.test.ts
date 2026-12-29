import {
  rotatePageShape,
  rotateSize,
  toPageRotation,
  type PageRotation,
} from './page-rotation';

const SIZE = { width: 300, height: 200 };

describe('toPageRotation', () => {
  it.each<PageRotation>([0, 90, 180, 270])('takes %i', (rotation) => {
    expect(toPageRotation(rotation)).toBe(rotation);
  });

  it('takes -0 for 0', () => {
    expect(toPageRotation(-0)).toBe(0);
  });

  it.each([45, 360, -90, NaN, Infinity, '90', null, undefined, [90]])(
    'refuses %s',
    (value) => {
      expect(toPageRotation(value)).toBeUndefined();
    },
  );
});

describe('the shape of a rotated page', () => {
  it.each<[PageRotation, number, number]>([
    [0, 300, 200],
    [90, 200, 300],
    [180, 300, 200],
    [270, 200, 300],
  ])('after %i degrees is %i x %i', (rotation, width, height) => {
    expect(rotateSize(SIZE, rotation)).toEqual({ width, height });
    const { size, proportions } = rotatePageShape(
      { size: SIZE, proportions: { aspectRatio: 1.5, format: 'custom' } },
      rotation,
    );
    expect(size).toEqual({ width, height });
    expect(proportions.aspectRatio).toBeCloseTo(width / height, 10);
  });

  it('keeps the paper format', () => {
    expect(
      rotatePageShape(
        {
          size: SIZE,
          proportions: { aspectRatio: Math.SQRT2, format: 'a-series' },
        },
        90,
      ).proportions.format,
    ).toBe('a-series');
  });
});
