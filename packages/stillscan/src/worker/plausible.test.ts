import { createFrame, type Frame } from '@stillscan/core';
import { isLostPicture, isPlausible } from './plausible';

const page = (value: number, format: 'rgba8' | 'rgba16f' = 'rgba8'): Frame => {
  const size = { width: 50, height: 70 };
  const length = size.width * size.height * 4;
  return createFrame({
    type: 'pixels',
    pixels:
      format === 'rgba8'
        ? { format, ...size, data: new Uint8ClampedArray(length).fill(value) }
        : { format, ...size, data: new Uint16Array(length).fill(value) },
  });
};

/** 0.5 as a half float. */
const HALF = 0x3800;

it('tells the frames of phones from those that an iPhone made of nothing', () => {
  const good = [
    { brightness: 0.58, noise: 0.0042, sharpness: 0.06 },
    { brightness: 0.27, noise: 0.0063, sharpness: 0.05 },
    { brightness: 0.05, noise: 0.08, sharpness: 0.05 },
    { brightness: 0.5, sharpness: 0 },
  ];
  const impossible = [
    { brightness: 0, noise: 0, sharpness: 0 },
    { brightness: 0.27, noise: 0.526, sharpness: 0.1 },
    { brightness: 0.028, noise: 1.6, sharpness: 0.27 },
  ];
  expect(good.map(isPlausible)).toEqual(good.map(() => true));
  expect(impossible.map(isPlausible)).toEqual(impossible.map(() => false));
});

it('finds a page that turned black on the way', () => {
  expect(isLostPicture(page(0), 0.45)).toBe(true);
  expect(isLostPicture(page(0, 'rgba16f'), 0.45)).toBe(true);
  expect(isLostPicture(page(0))).toBe(true);
  expect(isLostPicture(page(200), 0.45)).toBe(false);
  expect(isLostPicture(page(HALF, 'rgba16f'), 0.45)).toBe(false);
  // It was as dark as that before.
  expect(isLostPicture(page(1), 0.005)).toBe(false);
  expect(isLostPicture(page(1))).toBe(false);
});
