import {
  createFrame,
  createPlaneReader,
  shrinkPlanes,
  type Frame,
  type FrameScore,
} from '@stillscan/core';
import { notAborted, pixelsOf } from './frames.testing';
import { createDetailBurst } from './scene.testing';
import { createScoreStage } from './score';

/*
 * A camera's own planes against the same frame on a canvas. Chromium only:
 * the test needs a camera frame made of numbers, in the formats of phones.
 */

const SIZE = { width: 640, height: 848 };

interface Kind {
  readonly format: 'I420' | 'NV12';
  readonly isFullRange: boolean;
  readonly matrix: 'smpte170m' | 'bt709';
}

const KINDS: readonly Kind[] = [
  { format: 'I420', isFullRange: false, matrix: 'smpte170m' },
  { format: 'I420', isFullRange: true, matrix: 'bt709' },
  { format: 'NV12', isFullRange: false, matrix: 'bt709' },
];

/** What a camera would deliver for this picture. */
const asCameraFrame = (
  picture: Frame,
  { format, isFullRange, matrix }: Kind,
): VideoFrame => {
  const { data, width, height } = pixelsOf(picture);
  const [red, blue] = matrix === 'bt709' ? [0.2126, 0.0722] : [0.299, 0.114];
  const [black, light, colour] = isFullRange
    ? [0, 1, 1]
    : [16, 219 / 255, 224 / 255];
  const area = width * height;
  const planes = new Uint8ClampedArray((area * 3) / 2);
  const brightnessAt = (i: number): number =>
    red * data[i] + (1 - red - blue) * data[i + 1] + blue * data[i + 2];
  for (let i = 0; i < area; i++) {
    planes[i] = black + brightnessAt(i * 4) * light;
  }
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width / 2; x++) {
      const i = (2 * y * width + 2 * x) * 4;
      const y0 = brightnessAt(i);
      const u = 128 + ((data[i + 2] - y0) / (2 * (1 - blue))) * colour;
      const v = 128 + ((data[i] - y0) / (2 * (1 - red))) * colour;
      const at = (y * width) / 2 + x;
      if (format === 'NV12') {
        planes[area + 2 * at] = u;
        planes[area + 2 * at + 1] = v;
      } else {
        planes[area + at] = u;
        planes[area + area / 4 + at] = v;
      }
    }
  }
  return new VideoFrame(planes, {
    format,
    codedWidth: width,
    codedHeight: height,
    timestamp: 0,
    colorSpace: {
      fullRange: isFullRange,
      matrix,
      primaries: 'bt709',
      transfer: 'iec61966-2-1',
    },
  });
};

const scoreOf = async (frame: Frame): Promise<FrameScore> => {
  const result = await createScoreStage()({ frame }, notAborted());
  frame.close();
  if (!result.success) {
    throw new Error(result.error.detail);
  }
  return result.value;
};

const isChromium = navigator.userAgent.includes('Chrome');

describe.runIf(isChromium).each(KINDS)(
  'the planes of a camera frame, $format, full range $isFullRange, $matrix',
  (kind) => {
    it.each([
      { brightness: 1, noise: 1 },
      { brightness: 0.25, noise: 2 },
    ])('measure like a canvas at brightness $brightness', async (light) => {
      const picture = createDetailBurst({
        imageSize: SIZE,
        frameCount: 1,
        ...light,
      }).frame(0);
      const camera = asCameraFrame(picture, kind);
      const bitmap = await createImageBitmap(camera);
      const direct = await scoreOf(
        createFrame({ type: 'video-frame', videoFrame: camera }),
      );
      const drawn = await scoreOf(createFrame({ type: 'bitmap', bitmap }));
      const ratio = (name: keyof FrameScore): number =>
        (direct[name] ?? NaN) / (drawn[name] ?? NaN);
      console.log(
        JSON.stringify({ kind, light, direct, drawn }, (_, value) =>
          typeof value === 'number' ? Number(value.toFixed(4)) : value,
        ),
      );
      expect(Math.abs(ratio('noise') - 1)).toBeLessThan(0.06);
      expect(Math.abs(ratio('sharpness') - 1)).toBeLessThan(0.05);
      expect(Math.abs(ratio('brightness') - 1)).toBeLessThan(0.02);
    });

    it('become a small picture in the right colours', async () => {
      const colours = [
        [200, 60, 50],
        [40, 160, 80],
        [60, 70, 210],
        [230, 225, 215],
      ];
      const picture = createFrame({
        type: 'pixels',
        pixels: {
          format: 'rgba8',
          width: 64,
          height: 64,
          data: Uint8ClampedArray.from({ length: 64 * 64 * 4 }, (_, i) => {
            const pixel = i >> 2;
            const quarter =
              (pixel % 64 >= 32 ? 1 : 0) + (pixel >= 64 * 32 ? 2 : 0);
            return i % 4 === 3 ? 255 : colours[quarter][i % 4];
          }),
        },
      });
      const frame = createFrame({
        type: 'video-frame',
        videoFrame: asCameraFrame(picture, kind),
      });
      const planes = await createPlaneReader()(frame, {
        x: 0,
        y: 0,
        width: 64,
        height: 64,
      });
      frame.close();
      if (!planes) {
        throw new Error('no planes');
      }
      const { data } = shrinkPlanes(planes, { width: 4, height: 4 });
      [0, 3, 12, 15].forEach((pixel, i) =>
        colours[i].forEach((value, c) =>
          expect(Math.abs(data[pixel * 4 + c] - value)).toBeLessThan(5),
        ),
      );
    });
  },
);
