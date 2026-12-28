import { createFrame, type Frame, type PixelImage } from '@stillscan/core';
import { canScan, valueOf } from './bench.testing';
import { createPictureCodec, openPicture } from './picture-file';
import { createScene } from './simulated-camera.testing';
import type { WorkerLink } from './worker-link';
import { createOperations } from './worker/operations';

const context = { signal: new AbortController().signal };

const bytesOf = (frame: Frame): PixelImage => {
  if (frame.content.type !== 'pixels') {
    throw new Error('expected pixels');
  }
  return frame.content.pixels;
};

/** Root of the mean squared difference in brightness, in steps of a byte. */
const difference = (a: PixelImage, b: PixelImage): number => {
  const brightness = ({ data }: PixelImage, i: number): number =>
    0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  let sum = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    sum += (brightness(a, i) - brightness(b, i)) ** 2;
  }
  return Math.sqrt((sum * 4) / a.data.length);
};

describe.runIf(canScan)('stored pictures', () => {
  it('are good enough to straighten the page again', async () => {
    // The worker's functions work on the page as well, only not smoothly.
    const operations = createOperations();
    const codec = createPictureCodec({
      call: (async (_: string, input: never) =>
        operations.write(input, context)) as unknown as WorkerLink['call'],
    });
    const { frames, quads, size } = createScene({
      document: 'form',
      frameCount: 2,
      tremor: 0,
      flicker: 0,
      tilt: { x: 8, y: 5 },
    });
    const straighten = async (frame: Frame): Promise<PixelImage> => {
      const [quad] = quads;
      if (!quad) {
        throw new Error('no page');
      }
      const page = valueOf(
        await operations.straighten(
          { frame, quad, steps: [], frameCount: 1 },
          context,
        ),
      );
      return bytesOf(page.straightened);
    };
    const [first, second] = frames.map((image) =>
      createFrame(
        {
          type: 'pixels',
          pixels: { format: 'rgba8', ...size, data: image.data as never },
        },
        { origin: { offset: { x: 5, y: 7 }, fullSize: size } },
      ),
    );
    const file = valueOf(await codec.encode(first, 'source'));
    const restored = valueOf(await codec.decode(file));
    expect(restored.origin).toEqual(first.origin);
    const original = await straighten(first);
    const loss = difference(original, await straighten(restored));
    // The same view a moment later differs by nothing but the camera's noise.
    const noise = difference(original, await straighten(second));
    console.log(
      `stored picture: ${(file.size / (size.width * size.height)).toFixed(2)} bytes per pixel, loss ${loss.toFixed(2)}, camera noise ${noise.toFixed(2)} (of 255)`,
    );
    // The difference of two pictures has the noise of both.
    expect(loss).toBeLessThan((noise / Math.SQRT2) * 0.6);
  }, 60_000);
});

describe('opening a photo', () => {
  /** A JPEG of 2 x 1 cells, red and blue, that says it was taken with the phone turned. */
  const turnedPhoto = async (): Promise<Blob> => {
    const canvas = new OffscreenCanvas(64, 32);
    const drawing = canvas.getContext('2d');
    if (!drawing) {
      throw new Error('no 2D canvas');
    }
    drawing.fillStyle = 'red';
    drawing.fillRect(0, 0, 32, 32);
    drawing.fillStyle = 'blue';
    drawing.fillRect(32, 0, 32, 32);
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg' });
    // EXIF with one entry: orientation (0x0112) is 6, "turn right to view".
    const exif = Uint8Array.from([
      0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0,
      0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0,
    ]);
    return new Blob([jpeg.slice(0, 2), exif, jpeg.slice(2)], {
      type: 'image/jpeg',
    });
  };

  it('turns it the way it was taken', async () => {
    const frame = valueOf(await openPicture(await turnedPhoto()));
    expect([frame.width, frame.height]).toEqual([32, 64]);
    const drawing = new OffscreenCanvas(32, 64).getContext('2d');
    if (!drawing || frame.content.type !== 'bitmap') {
      throw new Error('unexpected');
    }
    drawing.drawImage(frame.content.bitmap, 0, 0);
    const [red, , blue] = drawing.getImageData(16, 8, 1, 1).data;
    expect(red).toBeGreaterThan(200);
    expect(blue).toBeLessThan(60);
    frame.close();
  });

  it('makes a huge one smaller and keeps its shape', async () => {
    const canvas = new OffscreenCanvas(8000, 4000);
    canvas.getContext('2d')?.fillRect(0, 0, 10, 10);
    const file = await canvas.convertToBlob({ type: 'image/png' });
    const frame = valueOf(await openPicture(file));
    expect(frame.width * frame.height).toBeLessThanOrEqual(4096 ** 2);
    expect(frame.width / frame.height).toBeCloseTo(2, 2);
    frame.close();
  }, 30_000);

  it('refuses one that would not fit into memory', async () => {
    // Only the header of a PNG that claims 20000 x 10000 pixels.
    const canvas = new OffscreenCanvas(1, 1);
    canvas.getContext('2d');
    const small = await canvas.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await small.arrayBuffer());
    const view = new DataView(bytes.buffer);
    view.setUint32(16, 20_000);
    view.setUint32(20, 10_000);
    const crc = (data: Uint8Array): number => {
      let value = 0xffffffff;
      for (const byte of data) {
        value ^= byte;
        for (let i = 0; i < 8; i++) {
          value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
        }
      }
      return (value ^ 0xffffffff) >>> 0;
    };
    view.setUint32(29, crc(bytes.subarray(12, 29)));
    const result = await openPicture(new Blob([bytes], { type: 'image/png' }));
    expect(result).toMatchObject({ error: { code: 'image-too-large' } });
  });
});
