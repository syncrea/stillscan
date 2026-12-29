import {
  drawFrame,
  drawToCanvas,
  fail,
  releaseCanvas,
  rotateSize,
  succeed,
  type ExportOptions,
  type Frame,
  type PageRotation,
  type PixelImage,
  type Result,
  type Size,
  type StageContext,
} from '@stillscan/core';
import type { GraphicsProvider } from '@stillscan/graphics';
import { need, runOnGpu } from './gpu-work';
import { FINISH } from './shaders';

export interface WriteOptions extends ExportOptions {
  /**
   * Rotates the picture, whatever it was made of, exactly pixel by pixel.
   * @defaultValue `0`
   */
  readonly rotation?: PageRotation;
}

/** Writes a page image to a file. The frame is only borrowed. */
export type PageExporter = (
  frame: Frame,
  options: WriteOptions,
  context: StageContext,
) => Promise<
  Result<
    Blob,
    | 'export-failed'
    | 'image-too-large'
    | 'graphics-unavailable'
    | 'graphics-lost'
    | 'out-of-memory'
    | 'aborted'
  >
>;

export type ExportFormat = ExportOptions['format'];

const MIME_TYPES: Readonly<Record<ExportFormat, string>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** Used when an export names no quality: text stays free of visible blocks. */
export const DEFAULT_EXPORT_QUALITY = 0.9;

/** Lanczos over three pixels of the smaller picture, one direction at a time, on the encoded values. */
const SHRINK = `
uniform sampler2D u_image;
uniform ivec2 u_direction;
const float PI = 3.14159265358979;
float lanczos(float x) {
  x = abs(x) * PI;
  return x < 1e-4 ? 1.0 : x >= 3.0 * PI ? 0.0 : 3.0 * sin(x) * sin(x / 3.0) / (x * x);
}
void main() {
  ivec2 size = textureSize(u_image, 0);
  float share = dot(uv, vec2(u_direction));
  float at = dot(gl_FragCoord.xy, vec2(u_direction));
  int last = u_direction.x * size.x + u_direction.y * size.y - 1;
  float scale = max(share * float(last + 1) / at, 1.0);
  float centre = share * float(last + 1);
  ivec2 across = ivec2(gl_FragCoord.xy) * (1 - u_direction);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = int(floor(centre - 3.0 * scale)); i <= int(ceil(centre + 3.0 * scale)); i++) {
    float w = lanczos((float(i) + 0.5 - centre) / scale);
    sum += w * texelFetch(u_image, across + clamp(i, 0, last) * u_direction, 0).rgb;
    total += w;
  }
  color = vec4(clamp(sum / total, 0.0, 1.0), 1.0);
}`;

const limitLongSide = (
  { width, height }: Size,
  maxLongSide = Infinity,
): Size => {
  const scale = Math.min(1, maxLongSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

/** Rows that are rotated at once. A copy of a whole page would take another 50 MB. */
const STRIP_HEIGHT = 256;

/** Puts pixels on a canvas, rotated. `putImageData` ignores the canvas' transform. */
const putRotated = (
  context: OffscreenCanvasRenderingContext2D,
  { data, width, height }: Size & { readonly data: Uint8ClampedArray },
  rotation: PageRotation,
): void => {
  // An app's own stage may hand over a part of a larger buffer.
  const { buffer, byteOffset } =
    data.byteOffset % 4 === 0 ? data : data.slice();
  const from = new Uint32Array(buffer, byteOffset, width * height);
  // The pixel that comes to the top left corner, and the way to the ones right of it and below.
  const [first, right, down] = {
    0: [0, 1, width],
    90: [(height - 1) * width, -width, 1],
    180: [width * height - 1, -1, -width],
    270: [width - 1, width, -1],
  }[rotation];
  const size = rotateSize({ width, height }, rotation);
  for (let top = 0; top < size.height; top += STRIP_HEIGHT) {
    const strip = new ImageData(
      size.width,
      Math.min(STRIP_HEIGHT, size.height - top),
    );
    const to = new Uint32Array(strip.data.buffer);
    for (let y = 0, i = 0; y < strip.height; y++) {
      let at = first + (top + y) * down;
      for (let x = 0; x < size.width; x++, i++, at += right) {
        to[i] = from[at];
      }
    }
    context.putImageData(strip, 0, top);
  }
};

/** Draws a picture on a canvas of its rotated size. */
const drawRotated = (
  context: OffscreenCanvasRenderingContext2D,
  image: ImageBitmap | OffscreenCanvas,
  rotation: PageRotation,
): void => {
  const { width, height } = image;
  // Every pixel lands on exactly one, so nothing may be blended.
  context.imageSmoothingEnabled = false;
  switch (rotation) {
    case 90:
      context.setTransform(0, 1, -1, 0, height, 0);
      break;
    case 180:
      context.setTransform(-1, 0, 0, -1, width, height);
      break;
    case 270:
      context.setTransform(0, -1, 1, 0, 0, width);
      break;
  }
  context.drawImage(image, 0, 0);
};

/** Encodes a drawn canvas and checks what the browser made of it. */
const encode = async (
  canvas: OffscreenCanvas,
  format: ExportFormat,
  quality: number,
): Promise<Result<Blob, 'export-failed'>> => {
  const type = MIME_TYPES[format];
  const blob = await canvas.convertToBlob({ type, quality });
  releaseCanvas(canvas);
  // A browser that cannot write a type silently writes PNG instead.
  return blob.type === type
    ? succeed(blob)
    : fail('export-failed', `this browser cannot write ${type}`);
};

/**
 * Tells whether this browser can write a format. Not every browser
 * writes WebP. Works in a worker and on the page.
 */
export const canExport = async (format: ExportFormat): Promise<boolean> => {
  try {
    const canvas = new OffscreenCanvas(1, 1);
    canvas.getContext('2d');
    return (await encode(canvas, format, 1)).success;
  } catch {
    return false;
  }
};

/** Resamples and rounds on the GPU, both directions in one go. */
const convertOnGpu = (
  graphics: GraphicsProvider,
  frame: Frame,
  size: Size,
  context: StageContext,
): ReturnType<typeof runOnGpu<PixelImage>> =>
  runOnGpu(graphics, context, (gpu) => {
    const { draw, pass, readPixels } = gpu.graphics;
    const source = gpu.upload(frame);
    const narrow = gpu.target(
      { width: size.width, height: frame.height },
      gpu.workFormat,
    );
    draw(pass(SHRINK), narrow, {
      textures: { u_image: source },
      uniforms: { u_direction: [1, 0] },
    });
    gpu.free(source);
    const small = gpu.target(size, gpu.workFormat);
    draw(pass(SHRINK), small, {
      textures: { u_image: narrow },
      uniforms: { u_direction: [0, 1] },
    });
    gpu.free(narrow);
    const target = gpu.target(size, 'rgba8');
    draw(pass(FINISH), target, { textures: { u_image: small } });
    return need(readPixels(target));
  });

/**
 * Makes the function that writes a page as JPEG, PNG or WebP. It needs an
 * `OffscreenCanvas` and is meant to run in the worker.
 *
 * The picture is scaled down to `maxLongSide` and never up, and rotated after
 * that, so a rotated page has the same pixels as one that is not. When the browser
 * cannot write the format, the export fails with `export-failed` rather than
 * handing out another one under the wrong name; ask `canExport` first.
 */
export const createExporter =
  (graphics: GraphicsProvider): PageExporter =>
  async (frame, options, context) => {
    const {
      format,
      quality = DEFAULT_EXPORT_QUALITY,
      maxLongSide,
      rotation = 0,
    } = options;
    if (maxLongSide !== undefined && !(maxLongSide >= 1)) {
      throw new Error(`stillscan: maxLongSide has to be 1 or more`);
    }
    if (context.signal.aborted) {
      return fail('aborted');
    }
    const size = limitLongSide(frame, maxLongSide);
    const { content } = frame;
    const isAsIs =
      size.width === frame.width &&
      size.height === frame.height &&
      !(content.type === 'pixels' && content.pixels.format === 'rgba16f');
    const converted = isAsIs
      ? undefined
      : await convertOnGpu(graphics, frame, size, context);
    if (converted && !converted.success) {
      return converted;
    }
    try {
      const { width, height } = rotateSize(size, rotation);
      const canvas = new OffscreenCanvas(width, height);
      const canvasContext = canvas.getContext('2d', { alpha: false });
      if (!canvasContext) {
        return fail('export-failed', 'no 2D canvas');
      }
      const pixels =
        converted?.value ??
        (content.type === 'pixels' ? content.pixels : undefined);
      if (pixels && rotation !== 0) {
        putRotated(
          canvasContext,
          { ...size, data: pixels.data as Uint8ClampedArray },
          rotation,
        );
      } else if (pixels) {
        canvasContext.putImageData(
          new ImageData(
            pixels.data as Uint8ClampedArray<ArrayBuffer>,
            size.width,
            size.height,
          ),
          0,
          0,
        );
      } else if (content.type === 'bitmap' && rotation !== 0) {
        drawRotated(canvasContext, content.bitmap, rotation);
      } else if (content.type !== 'pixels') {
        const picture = { content, ...size };
        const all = { x: 0, y: 0, ...size };
        if (rotation === 0) {
          drawFrame(canvasContext, picture, all, size);
        } else {
          // Its own turn comes first, and `drawFrame` does not take a second one.
          const upright = drawToCanvas(picture, all);
          drawRotated(canvasContext, upright, rotation);
          releaseCanvas(upright);
        }
      }
      const encoded = await encode(canvas, format, quality);
      return context.signal.aborted ? fail('aborted') : encoded;
    } catch (error) {
      // Browsers refuse a canvas that is too large or that they have no memory for.
      return fail('export-failed', String(error));
    }
  };
