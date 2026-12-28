import { createFrame, type Frame } from './frame';
import type { Rect } from './geometry';
import { createPlaneReader, type PlaneLayout } from './planes';

type Turn = 0 | 90 | 180 | 270;

const [WIDTH, HEIGHT] = [8, 12];

/** Brightness of a place in the upright picture; the colours have one value for 2 x 2 of them. */
const lumaAt = (x: number, y: number): number => y * WIDTH + x;
const blueAt = (x: number, y: number): number => 100 + y * 4 + x;
const redAt = (x: number, y: number): number => 200 + y * 4 + x;

/** Where an upright place lies in the picture as it is held. */
const held = (
  x: number,
  y: number,
  width: number,
  height: number,
  turn: Turn,
): readonly [x: number, y: number] => {
  switch (turn) {
    case 0:
      return [x, y];
    case 90:
      return [y, width - 1 - x];
    case 180:
      return [width - 1 - x, height - 1 - y];
    case 270:
      return [height - 1 - y, x];
  }
};

/** A camera frame in NV12 that has to be turned, partly as the browser says and partly as was found out. */
const cameraFrame = (told: Turn, found: Turn): Frame => {
  const turn = ((told + found) % 360) as Turn;
  const isOnItsSide = turn === 90 || turn === 270;
  const [width, height] = isOnItsSide ? [HEIGHT, WIDTH] : [WIDTH, HEIGHT];
  const y = new Uint8Array(width * height);
  const uv = new Uint8Array((width * height) / 2);
  for (let row = 0; row < HEIGHT; row++) {
    for (let column = 0; column < WIDTH; column++) {
      const [hx, hy] = held(column, row, WIDTH, HEIGHT, turn);
      y[hy * width + hx] = lumaAt(column, row);
    }
  }
  for (let row = 0; row < HEIGHT / 2; row++) {
    for (let column = 0; column < WIDTH / 2; column++) {
      const [hx, hy] = held(column, row, WIDTH / 2, HEIGHT / 2, turn);
      uv[hy * width + hx * 2] = blueAt(column, row);
      uv[hy * width + hx * 2 + 1] = redAt(column, row);
    }
  }
  const isToldOnItsSide = told === 90 || told === 270;
  const videoFrame = {
    format: 'NV12',
    rotation: told,
    visibleRect: { x: 0, y: 0, width, height },
    displayWidth: isToldOnItsSide ? height : width,
    displayHeight: isToldOnItsSide ? width : height,
    colorSpace: {},
    allocationSize: ({ rect }: { readonly rect: Rect }) =>
      (rect.width * rect.height * 3) / 2,
    copyTo: async (
      output: Uint8Array,
      { rect }: { readonly rect: Rect },
    ): Promise<readonly { offset: number; stride: number }[]> => {
      const area = rect.width * rect.height;
      for (let row = 0; row < rect.height; row++) {
        const start = (rect.y + row) * width + rect.x;
        output.set(y.subarray(start, start + rect.width), row * rect.width);
      }
      for (let row = 0; row < rect.height / 2; row++) {
        const start = (rect.y / 2 + row) * width + rect.x;
        output.set(
          uv.subarray(start, start + rect.width),
          area + row * rect.width,
        );
      }
      return [
        { offset: 0, stride: rect.width },
        { offset: area, stride: rect.width },
      ];
    },
    close: () => undefined,
  } as unknown as VideoFrame;
  return createFrame({
    type: 'video-frame',
    videoFrame,
    ...(found !== 0 && { turn: found }),
  });
};

const valuesOf = (
  data: Uint8Array,
  { offset, stride, step }: PlaneLayout,
  width: number,
  height: number,
): readonly number[] =>
  Array.from(
    { length: width * height },
    (_, i) =>
      data[offset + Math.floor(i / width) * stride + (i % width) * step],
  );

const expected = (
  { x, y, width, height }: Rect,
  at: (x: number, y: number) => number,
): readonly number[] =>
  Array.from({ length: width * height }, (_, i) =>
    at(x + (i % width), y + Math.floor(i / width)),
  );

describe('the planes of a camera frame', () => {
  it.each<readonly [Turn, Turn]>([
    [0, 0],
    [0, 90],
    [0, 180],
    [0, 270],
    [90, 0],
    [270, 0],
    [90, 180],
  ])(
    'are read upright when the browser says %i degrees and %i were found',
    async (told, found) => {
      const frame = cameraFrame(told, found);
      expect([frame.width, frame.height]).toEqual([WIDTH, HEIGHT]);
      for (const area of [
        { x: 0, y: 0, width: WIDTH, height: HEIGHT },
        { x: 2, y: 4, width: 4, height: 6 },
      ]) {
        const planes = await createPlaneReader()(frame, area);
        if (!planes) {
          throw new Error('no planes');
        }
        const { data, y, u, v, width, height } = planes;
        expect(planes.area).toEqual(area);
        const half = {
          x: area.x / 2,
          y: area.y / 2,
          width: width / 2,
          height: height / 2,
        };
        expect(valuesOf(data, y, width, height)).toEqual(
          expected(area, lumaAt),
        );
        expect(valuesOf(data, u, half.width, half.height)).toEqual(
          expected(half, blueAt),
        );
        expect(valuesOf(data, v, half.width, half.height)).toEqual(
          expected(half, redAt),
        );
      }
    },
  );

  it('are missing when the browser copied nothing, as Safari does without an error', async () => {
    const frame = cameraFrame(0, 0);
    const { content } = frame;
    if (content.type === 'video-frame') {
      Object.assign(content.videoFrame, { copyTo: async () => [] });
    }
    expect(
      await createPlaneReader()(frame, {
        x: 0,
        y: 0,
        width: WIDTH,
        height: HEIGHT,
      }),
    ).toBeUndefined();
  });
});
