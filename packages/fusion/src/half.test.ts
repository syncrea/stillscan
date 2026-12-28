import { createFrame, type CameraPlanes, type Frame } from '@stillscan/core';
import { createHalfPictures } from './half';
import { LUMA_WHITE } from './luma';

const SIZE = { width: 8, height: 6 };

/** A camera frame's planes with a stride that is wider than the picture. Only the brightness matters here. */
const planesAt = (x: number, y: number): CameraPlanes => {
  const stride = 10;
  const data = new Uint8Array(stride * SIZE.height + 3).fill(255);
  for (let row = 0; row < SIZE.height; row++) {
    for (let column = 0; column < SIZE.width; column++) {
      data[3 + row * stride + column] = 10 * row + column;
    }
  }
  const colour = { offset: 0, stride, step: 1 };
  return {
    ...SIZE,
    area: { x, y, ...SIZE },
    data,
    y: { offset: 3, stride, step: 1 },
    u: colour,
    v: colour,
    isFullRange: true,
    matrix: 'bt709',
  };
};

const part = (x: number, y: number, timestamp: number, width = 8): Frame =>
  createFrame(
    {
      type: 'pixels',
      pixels: {
        format: 'rgba8',
        width,
        height: 6,
        data: new Uint8ClampedArray(width * 6 * 4),
      },
    },
    {
      timestamp,
      origin: { offset: { x, y }, fullSize: { width: 40, height: 40 } },
    },
  );

describe('createHalfPictures', () => {
  it('finds the picture of a part again, and only of exactly this part', () => {
    const halves = createHalfPictures();
    const camera = part(0, 0, 7);
    halves.keep(camera, planesAt(4, 2));
    const found = halves.find(part(4, 2, 7));
    expect(found).toMatchObject({ width: 4, height: 3 });
    // The mean of 0, 1, 10 and 11, rounded, and two further to the right.
    const bytes = Array.from(found?.data ?? [], (v) => (v / LUMA_WHITE) * 255);
    expect(bytes.slice(0, 2).map(Math.round)).toEqual([6, 8]);
    expect(Math.round(bytes[4])).toBe(26);
    expect(halves.find(part(4, 2, 8))).toBeUndefined();
    expect(halves.find(part(6, 2, 7))).toBeUndefined();
    expect(halves.find(part(4, 2, 7, 10))).toBeUndefined();
    halves.clear();
    expect(halves.find(part(4, 2, 7))).toBeUndefined();
  });

  it('forgets the oldest', () => {
    const halves = createHalfPictures();
    for (let i = 0; i < 12; i++) {
      halves.keep(part(0, 0, i), planesAt(0, 0));
    }
    expect(halves.find(part(0, 0, 0))).toBeUndefined();
    expect(halves.find(part(0, 0, 11))).toBeDefined();
  });
});
