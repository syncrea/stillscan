import {
  copyToBitmap,
  createFrame,
  drawToCanvas,
  type Frame,
  type QuarterTurn,
  type Rect,
} from '@stillscan/core';
import { createGraphics } from './graphics';

/*
 * One colour per corner of the upright picture. Chromium and WebKit, because
 * the two differ in what they do with a part of a `VideoFrame`.
 */

const [WIDTH, HEIGHT] = [48, 64];
const COLOURS = ['#ff0000', '#00ff00', '#0000ff', '#ffffff'] as const;

/** A frame of the four colours as a sensor holds it that has to be turned by so much. */
const heldFrame = (turn: 0 | QuarterTurn): Frame => {
  const isOnItsSide = turn === 90 || turn === 270;
  const canvas = isOnItsSide
    ? new OffscreenCanvas(HEIGHT, WIDTH)
    : new OffscreenCanvas(WIDTH, HEIGHT);
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('no 2D canvas');
  }
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((-turn * Math.PI) / 180);
  COLOURS.forEach((colour, i) => {
    context.fillStyle = colour;
    context.fillRect(
      i % 2 === 0 ? -WIDTH / 2 : 0,
      i < 2 ? -HEIGHT / 2 : 0,
      WIDTH / 2,
      HEIGHT / 2,
    );
  });
  return createFrame({
    type: 'video-frame',
    videoFrame: new VideoFrame(canvas, { timestamp: 0 }),
    ...(turn !== 0 && { turn }),
  });
};

/** The colours in the middle of the four quarters of a picture. */
const quartersOf = (picture: ImageBitmap | OffscreenCanvas): string[] => {
  const { width, height } = picture;
  const context = new OffscreenCanvas(width, height).getContext('2d');
  context?.drawImage(picture, 0, 0);
  return COLOURS.map((_, i) => {
    const pixel = context?.getImageData(
      Math.floor((width * (i % 2 === 0 ? 1 : 3)) / 4),
      Math.floor((height * (i < 2 ? 1 : 3)) / 4),
      1,
      1,
    ).data;
    return `#${[...(pixel ?? [])]
      .slice(0, 3)
      .map((value) => (value > 127 ? 'ff' : '00'))
      .join('')}`;
  });
};

const drawable = (frame: Frame) => {
  const { content, width, height } = frame;
  if (content.type === 'pixels') {
    throw new Error('expected a picture');
  }
  return { content, width, height };
};

const WHOLE: Rect = { x: 0, y: 0, width: WIDTH, height: HEIGHT };
/** Only the lower right quarter, which is white. */
const CORNER: Rect = { x: 24, y: 32, width: 24, height: 32 };

describe.each([0, 90, 180, 270] as const)(
  'a frame that has to be turned by %i degrees',
  (turn) => {
    let frame: Frame;
    beforeEach(() => {
      frame = heldFrame(turn);
    });
    afterEach(() => frame.close());

    it('has the upright size', () => {
      expect([frame.width, frame.height]).toEqual([WIDTH, HEIGHT]);
    });

    it('is copied and drawn upright', async () => {
      const bitmap = await copyToBitmap(drawable(frame), WHOLE);
      expect([bitmap.width, bitmap.height]).toEqual([WIDTH, HEIGHT]);
      expect(quartersOf(bitmap)).toEqual(COLOURS);
      const small = drawToCanvas(drawable(frame), WHOLE, {
        width: 12,
        height: 16,
      });
      expect(quartersOf(small)).toEqual(COLOURS);
    });

    it('gives the part that was asked for, not the whole picture squeezed into it', async () => {
      const bitmap = await copyToBitmap(drawable(frame), CORNER);
      expect([bitmap.width, bitmap.height]).toEqual([24, 32]);
      expect(new Set(quartersOf(bitmap))).toEqual(new Set(['#ffffff']));
      const half = await copyToBitmap(drawable(frame), CORNER, {
        width: 12,
        height: 16,
      });
      expect([half.width, half.height]).toEqual([12, 16]);
      expect(new Set(quartersOf(half))).toEqual(new Set(['#ffffff']));
    });

    it('is upright on the GPU', () => {
      const graphics = createGraphics();
      if (!graphics.success) {
        throw new Error(graphics.error.detail);
      }
      const { upload, createTarget, pass, draw, readPixels, dispose } =
        graphics.value;
      const texture = upload(frame);
      const target = createTarget({ width: WIDTH, height: HEIGHT });
      if (!texture.success || !target.success) {
        throw new Error('no texture');
      }
      draw(
        pass(
          'uniform sampler2D u_image;\nvoid main() { color = texelFetch(u_image, ivec2(gl_FragCoord.xy), 0); }',
        ),
        target.value,
        { textures: { u_image: texture.value } },
      );
      const pixels = readPixels(target.value);
      if (!pixels.success || pixels.value.format !== 'rgba8') {
        throw new Error('no pixels');
      }
      const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
      canvas
        .getContext('2d')
        ?.putImageData(new ImageData(pixels.value.data, WIDTH, HEIGHT), 0, 0);
      expect(quartersOf(canvas)).toEqual(COLOURS);
      dispose();
    });
  },
);
