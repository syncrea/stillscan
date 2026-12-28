import {
  drawFrame,
  fail,
  releaseCanvas,
  succeed,
  type ExportOptions,
  type Frame,
  type PixelImage,
  type Result,
  type Size,
  type StageContext,
} from '@stillscan/core';
import type { GraphicsProvider } from '@stillscan/graphics';
import { need, runOnGpu } from './gpu-work';
import { FINISH } from './shaders';

/** Writes a page image to a file. The frame is only borrowed. */
export type PageExporter = (
  frame: Frame,
  options: ExportOptions,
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
 * The picture is scaled down to `maxLongSide` and never up. When the browser
 * cannot write the format, the export fails with `export-failed` rather than
 * handing out another one under the wrong name; ask `canExport` first.
 */
export const createExporter =
  (graphics: GraphicsProvider): PageExporter =>
  async (frame, options, context) => {
    const { format, quality = DEFAULT_EXPORT_QUALITY, maxLongSide } = options;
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
      const canvas = new OffscreenCanvas(size.width, size.height);
      const canvasContext = canvas.getContext('2d', { alpha: false });
      if (!canvasContext) {
        return fail('export-failed', 'no 2D canvas');
      }
      const pixels =
        converted?.value ??
        (content.type === 'pixels' ? content.pixels : undefined);
      if (pixels) {
        canvasContext.putImageData(
          new ImageData(
            pixels.data as Uint8ClampedArray<ArrayBuffer>,
            size.width,
            size.height,
          ),
          0,
          0,
        );
      } else if (content.type !== 'pixels') {
        drawFrame(
          canvasContext,
          { content, ...size },
          { x: 0, y: 0, ...size },
          size,
        );
      }
      const encoded = await encode(canvas, format, quality);
      return context.signal.aborted ? fail('aborted') : encoded;
    } catch (error) {
      // Browsers refuse a canvas that is too large or that they have no memory for.
      return fail('export-failed', String(error));
    }
  };
