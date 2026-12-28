import {
  createFrame,
  type ExportOptions,
  type Frame,
  type PixelImage,
} from '@stillscan/core';
import { createGraphicsProvider, toHalfFloat } from '@stillscan/graphics';
import { canExport, createExporter } from './export';
import { context, ok } from './scenes.testing';

const [WIDTH, HEIGHT] = [300, 200];

/** Red grows to the right, green downwards. */
const picture: PixelImage = {
  format: 'rgba8',
  width: WIDTH,
  height: HEIGHT,
  data: Uint8ClampedArray.from({ length: WIDTH * HEIGHT * 4 }, (_, i) => {
    const pixel = i >> 2;
    return [
      ((pixel % WIDTH) * 255) / WIDTH,
      (Math.floor(pixel / WIDTH) * 255) / HEIGHT,
      90,
      255,
    ][i % 4];
  }),
};

const read = async (blob: Blob): Promise<ImageData> => {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const canvasContext = canvas.getContext(
    '2d',
  ) as OffscreenCanvasRenderingContext2D;
  canvasContext.drawImage(bitmap, 0, 0);
  return canvasContext.getImageData(0, 0, bitmap.width, bitmap.height);
};

describe('export', () => {
  const graphics = createGraphicsProvider();
  const frame = createFrame({ type: 'pixels', pixels: picture });
  afterAll(() => graphics.dispose());

  const write = async (
    options: ExportOptions,
    source: Frame = frame,
  ): Promise<Blob> =>
    ok(await createExporter(graphics)(source, options, context));

  it('writes PNG without a loss', async () => {
    const blob = await write({ format: 'png' });
    expect(blob.type).toBe('image/png');
    const { data } = await read(blob);
    expect(data.every((v, i) => v === picture.data[i])).toBe(true);
  });

  it('writes JPEG, smaller with less quality', async () => {
    const good = await write({ format: 'jpeg', quality: 0.95 });
    const small = await write({ format: 'jpeg', quality: 0.3 });
    expect(good.type).toBe('image/jpeg');
    expect(small.size).toBeLessThan(good.size);
  });

  it('writes real WebP, or fails with a code where the browser cannot', async () => {
    const result = await createExporter(graphics)(
      frame,
      { format: 'webp' },
      context,
    );
    if (await canExport('webp')) {
      const { value } = result as { value: Blob };
      expect(value.type).toBe('image/webp');
      expect(await value.slice(8, 12).text()).toBe('WEBP');
    } else {
      expect(result).toMatchObject({ error: { code: 'export-failed' } });
    }
  });

  it('reports a browser that writes PNG instead', async () => {
    vi.spyOn(OffscreenCanvas.prototype, 'convertToBlob').mockResolvedValue(
      new Blob([], { type: 'image/png' }),
    );
    expect(await canExport('webp')).toBe(false);
    expect(
      await createExporter(graphics)(frame, { format: 'webp' }, context),
    ).toMatchObject({ error: { code: 'export-failed' } });
    vi.restoreAllMocks();
  });

  it('scales down to the maximum long side and never up', async () => {
    const small = await read(await write({ format: 'png', maxLongSide: 100 }));
    expect([small.width, small.height]).toEqual([100, 67]);
    const at = (33 * 100 + 50) * 4;
    expect(Math.abs(small.data[at] - 128)).toBeLessThan(3);
    expect(Math.abs(small.data[at + 1] - 127)).toBeLessThan(3);
    const same = await read(await write({ format: 'png', maxLongSide: 900 }));
    expect([same.width, same.height]).toEqual([WIDTH, HEIGHT]);
  });

  it('averages fine detail when scaling down', async () => {
    const checked = createFrame({
      type: 'pixels',
      pixels: {
        ...picture,
        format: 'rgba8',
        data: Uint8ClampedArray.from(picture.data, (_, i) =>
          i % 4 === 3 || ((i >> 2) + Math.floor((i >> 2) / WIDTH)) % 2
            ? 255
            : 0,
        ),
      },
    });
    const { data } = await read(
      await write({ format: 'png', maxLongSide: 110 }, checked),
    );
    const reds = [...data.filter((_, i) => i % 4 === 0)].slice(550, 6000);
    expect(Math.min(...reds)).toBeGreaterThan(110);
    expect(Math.max(...reds)).toBeLessThan(145);
  });

  it('takes half floats and bitmaps', async () => {
    const halves = createFrame({
      type: 'pixels',
      pixels: {
        format: 'rgba16f',
        width: WIDTH,
        height: HEIGHT,
        data: Uint16Array.from(picture.data, (v) => toHalfFloat(v / 255)),
      },
    });
    const bitmap = createFrame({
      type: 'bitmap',
      bitmap: await createImageBitmap(
        new ImageData(new Uint8ClampedArray(picture.data), WIDTH, HEIGHT),
      ),
    });
    for (const source of [halves, bitmap]) {
      const { data } = await read(await write({ format: 'png' }, source));
      expect(data.every((v, i) => Math.abs(v - picture.data[i]) <= 1)).toBe(
        true,
      );
      expect(source.isClosed).toBe(false);
    }
  });

  it('works in a worker without the GPU', async () => {
    const worker = new Worker(
      new URL('./export.worker.testing.ts', import.meta.url),
      { type: 'module' },
    );
    const type = await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = ({ message }) => reject(new Error(message));
    });
    worker.terminate();
    expect(type).toBe('image/jpeg');
  });
});
