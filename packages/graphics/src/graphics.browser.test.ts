import {
  createFrame,
  type Frame,
  type PixelImage,
  type Result,
} from '@stillscan/core';
import { server } from 'vitest/browser';
import {
  createGraphics,
  createGraphicsProvider,
  type Graphics,
} from './graphics';
import { fromHalfFloat } from './half-float';

const ok = <T>(result: Result<T>): T => {
  if (!result.success) {
    throw new Error(`${result.error.code} ${result.error.detail ?? ''}`);
  }
  return result.value;
};

const COPY = `uniform sampler2D u_image;
void main() { color = texture(u_image, uv); }`;

/** 4 x 3 pixels, all different: red is the column, green the row. */
const pattern: PixelImage = {
  format: 'rgba8',
  width: 4,
  height: 3,
  data: Uint8ClampedArray.from({ length: 48 }, (_, i) => {
    const pixel = Math.floor(i / 4);
    return [(pixel % 4) * 60, Math.floor(pixel / 4) * 90, 17, 255][i % 4];
  }),
};

const pixelFrame = (): Frame =>
  createFrame({ type: 'pixels', pixels: pattern });

const imageData = (): ImageData =>
  new ImageData(new Uint8ClampedArray(pattern.data), 4, 3);

const canvasWithPattern = (): OffscreenCanvas => {
  const canvas = new OffscreenCanvas(4, 3);
  canvas.getContext('2d')?.putImageData(imageData(), 0, 0);
  return canvas;
};

describe('graphics', () => {
  let graphics: Graphics;

  beforeEach(() => {
    graphics = ok(createGraphics());
  });
  afterEach(() => graphics.dispose());

  const copy = (frame: Frame): PixelImage => {
    const source = ok(graphics.upload(frame, 'nearest'));
    const target = ok(graphics.createTarget(frame));
    graphics.draw(graphics.pass(COPY), target, {
      textures: { u_image: source },
    });
    return ok(graphics.readPixels(target));
  };

  it('brings pixels through the GPU unchanged and upright', () => {
    expect(copy(pixelFrame())).toEqual(pattern);
  });

  it('uploads bitmaps upright and leaves them open', async () => {
    const bitmap = await createImageBitmap(imageData());
    const frame = createFrame({ type: 'bitmap', bitmap });
    expect(copy(frame)).toEqual(pattern);
    expect(frame.isClosed).toBe(false);
    frame.close();
  });

  it('uploads video frames upright', () => {
    const videoFrame = new VideoFrame(canvasWithPattern(), { timestamp: 0 });
    const frame = createFrame({ type: 'video-frame', videoFrame });
    const { data } = copy(frame);
    frame.close();
    // Some browsers convert the colours of a video frame, so allow a little.
    pattern.data.forEach((value, i) => {
      expect(Math.abs(data[i] - value)).toBeLessThanOrEqual(3);
    });
  });

  it('places the origin at the top left with pixel centres at .5', () => {
    const target = ok(graphics.createTarget({ width: 2, height: 2 }));
    const pass = graphics.pass(
      'void main() { color = vec4(gl_FragCoord.xy / 10.0, uv); }',
    );
    graphics.draw(pass, target);
    const { data } = ok(graphics.readPixels(target));
    expect([...data.slice(0, 4)]).toEqual([13, 13, 64, 64]);
    expect([...data.slice(4, 8)]).toEqual([38, 13, 191, 64]);
  });

  it('draws to the canvas upright', async () => {
    const canvas = new OffscreenCanvas(4, 3);
    const onCanvas = ok(createGraphics(canvas));
    const source = ok(onCanvas.upload(pixelFrame(), 'nearest'));
    onCanvas.draw(onCanvas.pass(COPY), null, {
      textures: { u_image: source },
    });
    const bitmap = canvas.transferToImageBitmap();
    const flat = new OffscreenCanvas(4, 3).getContext('2d');
    flat?.drawImage(bitmap, 0, 0);
    expect(flat?.getImageData(0, 0, 4, 3).data).toEqual(pattern.data);
    onCanvas.dispose();
  });

  it('reads matrices row by row, like homographies', () => {
    const source = ok(graphics.upload(pixelFrame(), 'nearest'));
    const target = ok(graphics.createTarget({ width: 1, height: 1 }));
    const pass = graphics.pass(`uniform sampler2D u_image;
      uniform mat3 u_h;
      void main() {
        color = texture(u_image, project(u_h, gl_FragCoord.xy) / vec2(4.0, 3.0));
      }`);
    graphics.draw(pass, target, {
      textures: { u_image: source },
      uniforms: { u_h: [1, 0, 2, 0, 1, 1, 0, 0, 1] },
    });
    expect([...ok(graphics.readPixels(target)).data]).toEqual([
      120, 90, 17, 255,
    ]);
  });

  it('sums into a half float target beyond the range of a byte', () => {
    const target = ok(
      graphics.createTarget({ width: 2, height: 1, format: 'rgba16f' }),
    );
    const pass = graphics.pass(`uniform float u_value;
      void main() { color = vec4(u_value, 1.0, 0.0, 0.5); }`);
    [0.25, 0.5, 1.5].forEach((u_value) =>
      graphics.draw(pass, target, { uniforms: { u_value }, blend: 'add' }),
    );
    expect([...ok(graphics.readFloats(target))]).toEqual([
      2.25, 3, 0, 1.5, 2.25, 3, 0, 1.5,
    ]);
    const halves = ok(graphics.readPixels(target));
    expect(halves.format).toBe('rgba16f');
    expect([...halves.data].slice(0, 4).map(fromHalfFloat)).toEqual([
      2.25, 3, 0, 1.5,
    ]);
    // And back up again.
    const again = ok(
      graphics.upload(createFrame({ type: 'pixels', pixels: halves })),
    );
    expect(again.format).toBe('rgba16f');
  });

  it('refuses images larger than the GPU allows', () => {
    const width = graphics.capabilities.maxTextureSize + 1;
    expect(graphics.createTarget({ width, height: 1 })).toMatchObject({
      success: false,
      error: { code: 'image-too-large' },
    });
  });

  it('throws for a shader that does not compile', () => {
    expect(() => graphics.pass('void main() { color = 1; }')).toThrow(
      'shader failed',
    );
  });

  // WebKit switches WebGL in workers on for Apple systems only
  // (ENABLE_WEBGL_IN_WORKERS), so the Linux build cannot show this. Only a
  // real iPhone or Mac can.
  it.skipIf(server.browser === 'webkit')('works in a worker', async () => {
    const worker = new Worker(
      new URL('./graphics.worker.testing.ts', import.meta.url),
      { type: 'module' },
    );
    const answer = await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = ({ message }) => reject(new Error(message));
    });
    worker.terminate();
    expect(answer).toEqual([255, 128, 0, 255]);
  });
});

describe('losing the GPU', () => {
  it('turns into a code instead of an exception, and the provider recovers', async () => {
    const provider = createGraphicsProvider();
    const graphics = ok(provider.get());
    expect(ok(provider.get())).toBe(graphics);
    const target = ok(graphics.createTarget({ width: 2, height: 2 }));
    graphics.gl.getExtension('WEBGL_lose_context')?.loseContext();

    const pass = graphics.pass('void main() { color = vec4(1.0); }');
    graphics.draw(pass, target);
    ok(graphics.createTarget({ width: 2, height: 2 }));
    expect(graphics.readPixels(target)).toEqual({
      success: false,
      error: { code: 'graphics-lost' },
    });

    const fresh = ok(provider.get());
    expect(fresh).not.toBe(graphics);
    const again = ok(fresh.createTarget({ width: 1, height: 1 }));
    fresh.draw(fresh.pass('void main() { color = vec4(1.0); }'), again);
    expect([...ok(fresh.readPixels(again)).data]).toEqual([255, 255, 255, 255]);
    provider.dispose();
  });
});
