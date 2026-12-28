import { createFrame } from '@stillscan/core';
import { createGraphics, type Graphics } from '@stillscan/graphics';
import { SHRINK_WAYS, STRIP_WAYS, type Way } from './speed-ways';

const WIDTH = 640;
const HEIGHT = 480;
/** Even corners, as the page makes sure. */
const AREA = { x: 160, y: 40, width: 400, height: 380 };

/** A grey ramp from left to right, as a phone's camera delivers it: brightness first, then the colours. */
const cameraFrame = (): VideoFrame => {
  const data = new Uint8Array((WIDTH * HEIGHT * 3) / 2).fill(128);
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    data[i] = 40 + ((i % WIDTH) * 180) / WIDTH;
  }
  return new VideoFrame(data, {
    format: 'I420',
    codedWidth: WIDTH,
    codedHeight: HEIGHT,
    timestamp: 0,
    colorSpace: {
      fullRange: true,
      matrix: 'bt709',
      primaries: 'bt709',
      transfer: 'bt709',
    },
  });
};

describe.runIf(
  typeof VideoFrame === 'function' && navigator.userAgent.includes('Chrome'),
)('the ways to read a camera frame', () => {
  let graphics: Graphics;

  beforeAll(() => {
    const created = createGraphics();
    if (!created.success) {
      throw new Error(created.error.code);
    }
    graphics = created.value;
  });
  afterAll(() => graphics.dispose());

  const brightnessOf = async (way: Way): Promise<number> => {
    const frame = createFrame({
      type: 'video-frame',
      videoFrame: cameraFrame(),
    });
    const result = await way(frame, AREA, graphics);
    frame.close();
    if (!result.success) {
      throw new Error(result.error.detail);
    }
    return result.value.brightness;
  };

  it.each(Object.entries(STRIP_WAYS))('%s sees the area', async (_, way) => {
    const middle = AREA.x + AREA.width / 2;
    const expected = 40 + (middle * 180) / WIDTH;
    expect(Math.abs((await brightnessOf(way)) - expected)).toBeLessThan(3);
  });

  it.each(Object.entries(SHRINK_WAYS))(
    '%s sees the whole picture',
    async (_, way) => {
      expect(Math.abs((await brightnessOf(way)) - 130)).toBeLessThan(3);
    },
  );
});
