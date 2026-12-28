import {
  createFrame,
  type ModelInput,
  type PixelImage,
  type Rect,
} from '@stillscan/core';
import { fromHalfFloat, toHalfFloat } from '@stillscan/graphics';
import {
  frameToInput,
  pixelsToInput,
  placeFrame,
  shrinkPixels,
} from './preprocess';

const input = (options: Partial<ModelInput> = {}): ModelInput => ({
  width: 2,
  height: 2,
  layout: 'nchw',
  channelOrder: 'rgb',
  dataType: 'float32',
  resize: 'stretch',
  scale: 1,
  ...options,
});

const greyImage = (
  width: number,
  height: number,
  values: readonly number[],
): PixelImage => ({
  format: 'rgba8',
  width,
  height,
  data: Uint8ClampedArray.from(values.flatMap((v) => [v, v, v, 255])),
});

const redOf = (rgba: ArrayLike<number>): number[] =>
  Array.from(rgba).filter((_, i) => i % 4 === 0);

describe('placeFrame', () => {
  it('fills the input when stretching', () => {
    expect(
      placeFrame(
        { width: 2160, height: 3840 },
        { width: 256, height: 128, resize: 'stretch' },
      ),
    ).toEqual({ x: 0, y: 0, width: 256, height: 128 });
  });

  it('keeps the proportions and centres when letterboxing', () => {
    const size = { width: 256, height: 256, resize: 'letterbox' } as const;
    expect(placeFrame({ width: 2160, height: 3840 }, size)).toEqual({
      x: 56,
      y: 0,
      width: 144,
      height: 256,
    });
    expect(placeFrame({ width: 4000, height: 10 }, size)).toEqual({
      x: 0,
      y: 127,
      width: 256,
      height: 1,
    });
  });
});

describe('shrinkPixels', () => {
  it('averages everything a target pixel covers, also in part', () => {
    const image = greyImage(3, 1, [0, 90, 240]);
    const [left, right] = redOf(shrinkPixels(image, { width: 2, height: 1 }));
    // One and a half source pixels each.
    expect(left).toBeCloseTo((0 + 90 / 2) / 1.5, 3);
    expect(right).toBeCloseTo((90 / 2 + 240) / 1.5, 3);
  });

  it('keeps a small picture as it is when enlarging', () => {
    const image = greyImage(1, 2, [10, 200]);
    expect(redOf(shrinkPixels(image, { width: 2, height: 4 }))).toEqual([
      10, 10, 10, 10, 200, 200, 200, 200,
    ]);
  });

  it('reads half floats, where 1 is white', () => {
    const image: PixelImage = {
      format: 'rgba16f',
      width: 2,
      height: 1,
      data: Uint16Array.from([1, 0.5, 0, 1, 0, 0.5, 1, 1], toHalfFloat),
    };
    const [r, g, b] = shrinkPixels(image, { width: 1, height: 1 });
    expect([r, g, b]).toEqual([127.5, 127.5, 127.5]);
  });
});

describe('pixelsToInput', () => {
  const full: Rect = { x: 0, y: 0, width: 2, height: 2 };
  // Red, green and blue of pixel n are n1, n2 and n3.
  const rgba = [0, 1, 2, 3].flatMap((n) => [
    n * 10 + 1,
    n * 10 + 2,
    n * 10 + 3,
    255,
  ]);

  it.each([
    ['nchw', 'rgb', [1, 11, 21, 31, 2, 12, 22, 32, 3, 13, 23, 33]],
    ['nchw', 'bgr', [3, 13, 23, 33, 2, 12, 22, 32, 1, 11, 21, 31]],
    ['nhwc', 'rgb', [1, 2, 3, 11, 12, 13, 21, 22, 23, 31, 32, 33]],
    ['nhwc', 'bgr', [3, 2, 1, 13, 12, 11, 23, 22, 21, 33, 32, 31]],
  ] as const)('orders %s %s', (layout, channelOrder, expected) => {
    const values = pixelsToInput(rgba, full, input({ layout, channelOrder }));
    expect(Array.from(values)).toEqual(expected);
  });

  it('applies scale, mean and deviation in channel order', () => {
    const values = pixelsToInput(
      [255, 0, 51, 255],
      { x: 0, y: 0, width: 1, height: 1 },
      input({
        width: 1,
        height: 1,
        channelOrder: 'bgr',
        scale: 1 / 255,
        mean: [0.1, 0.2, 0.3],
        deviation: [1, 2, 0.5],
      }),
    );
    expect(values[0]).toBeCloseTo(0.1, 5);
    expect(values[1]).toBeCloseTo(-0.1, 5);
    expect(values[2]).toBeCloseTo(1.4, 5);
  });

  it('pads with black, not with zero', () => {
    const values = pixelsToInput(
      [255, 255, 255, 255, 255, 255, 255, 255],
      { x: 1, y: 0, width: 1, height: 2 },
      input({ scale: 1 / 255, mean: [0.5, 0.5, 0.5] }),
    );
    expect(Array.from(values.slice(0, 4))).toEqual([-0.5, 0.5, -0.5, 0.5]);
  });

  it('writes half floats', () => {
    const values = pixelsToInput(rgba, full, input({ dataType: 'float16' }));
    expect(values).toBeInstanceOf(Uint16Array);
    expect(Array.from(values.slice(0, 4), fromHalfFloat)).toEqual([
      1, 11, 21, 31,
    ]);
  });
});

it('reads a frame without closing it', () => {
  const pixels = greyImage(2, 1, [50, 100]);
  const frame = createFrame({ type: 'pixels', pixels });
  const values = frameToInput(frame, input({ resize: 'letterbox' }));
  expect(Array.from(values ?? []).slice(0, 4)).toEqual([50, 100, 0, 0]);
  expect(frame.isClosed).toBe(false);
});
