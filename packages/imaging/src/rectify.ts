import {
  createFrame,
  fail,
  frameArea,
  fullFrameSize,
  homographyBetweenQuads,
  mapQuad,
  pageOutputSize,
  quadBounds,
  quadFromSize,
  succeed,
  validateQuad,
  type Frame,
  type Quad,
  type RectifyInput,
  type RectifyStage,
  type Size,
} from '@stillscan/core';
import type { GraphicsProvider } from '@stillscan/graphics';
import { measureProportions } from './proportions';
import { need, runOnGpu } from './gpu-work';
import { cropFrame } from './crop';

export interface RectifyOptions {
  /** Pixels of the result at most. Larger pages are scaled down. A function is asked for each page. */
  readonly maxPixels?: number | (() => number);
}

/**
 * A4 at about 400 dpi, more than a 4K camera resolves. It is also the largest
 * canvas older iPhones can export.
 */
export const DEFAULT_MAX_PIXELS = 4096 * 4096;

/**
 * Catmull-Rom, which is sharp and barely rings. Where the source is finer than
 * the output, the kernel grows with the step, so nothing flickers. It works on
 * the encoded values: that keeps thin dark strokes dark.
 * What the camera did not see is white.
 */
const RESAMPLE = `
uniform sampler2D u_image;
uniform mat3 u_output_to_source;
const float BORDER = 2.5;
float cubic(float x) {
  x = abs(x);
  return x < 1.0 ? (1.5 * x - 2.5) * x * x + 1.0
    : x < 2.0 ? ((-0.5 * x + 2.5) * x - 4.0) * x + 2.0
    : 0.0;
}
void main() {
  // The outermost pixels mix page and table, so the ones next to them are repeated.
  vec2 at = clamp(gl_FragCoord.xy, vec2(BORDER), gl_FragCoord.xy / uv - BORDER);
  vec3 q = u_output_to_source * vec3(at, 1.0);
  vec2 p = q.xy / q.z;
  vec2 dx = (u_output_to_source[0].xy - p * u_output_to_source[0].z) / q.z;
  vec2 dy = (u_output_to_source[1].xy - p * u_output_to_source[1].z) / q.z;
  vec2 stretch = clamp(vec2(length(vec2(dx.x, dy.x)), length(vec2(dx.y, dy.y))), 1.0, 4.0);
  ivec2 last = textureSize(u_image, 0) - 1;
  ivec2 first = ivec2(floor(p - 2.0 * stretch));
  ivec2 end = ivec2(ceil(p + 2.0 * stretch));
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int y = first.y; y <= end.y; y++) {
    float wy = cubic((float(y) + 0.5 - p.y) / stretch.y);
    if (wy == 0.0) continue;
    for (int x = first.x; x <= end.x; x++) {
      float w = wy * cubic((float(x) + 0.5 - p.x) / stretch.x);
      sum += w * texelFetch(u_image, clamp(ivec2(x, y), ivec2(0), last), 0).rgb;
      total += w;
    }
  }
  vec2 inside = clamp(min(p, vec2(last + 1) - p) + 1.0, 0.0, 1.0);
  color = vec4(mix(vec3(1.0), clamp(sum / total, 0.0, 1.0), inside.x * inside.y), 1.0);
}`;

const limitSize = (
  { width, height }: Size,
  maxSide: number,
  maxPixels: number,
): Size => {
  const scale = Math.min(
    1,
    maxSide / Math.max(width, height),
    Math.sqrt(maxPixels / (width * height)),
  );
  return scale === 1
    ? { width, height }
    : {
        width: Math.max(1, Math.floor(width * scale)),
        height: Math.max(1, Math.floor(height * scale)),
      };
};

interface Source {
  readonly frame: Frame;
  readonly quad: Quad;
  /** Set when `frame` was made here and has to be closed. */
  readonly isOwn: boolean;
}

/** The frame itself, or only the page's part of it when the GPU cannot take it whole. */
const fitSource = async (
  { frame, quad }: RectifyInput,
  maxSide: number,
): Promise<Source | undefined> => {
  if (Math.max(frame.width, frame.height) <= maxSide) {
    return { frame, quad, isOwn: false };
  }
  const cropped = await cropFrame(frame, quadBounds(quad), maxSide);
  return (
    cropped && {
      frame: cropped.frame,
      quad: mapQuad(quad, ({ x, y }) => ({
        x: (x - cropped.area.x) * (cropped.frame.width / cropped.area.width),
        y: (y - cropped.area.y) * (cropped.frame.height / cropped.area.height),
      })),
      isOwn: true,
    }
  );
};

/**
 * Makes the stage that turns the area inside four corners into an upright
 * page with its true proportions.
 *
 * The result has the resolution of the page's longest side in the picture.
 * `rgba16f` input gives `rgba16f` output, so a stack keeps its precision;
 * everything else gives `rgba8`. Input beyond the GPU's limit is cropped to the
 * page and then scaled down, output beyond it is scaled down. Only half-float
 * pages that are too large even when cropped fail with `image-too-large`.
 */
export const createRectifyStage =
  (
    graphics: GraphicsProvider,
    { maxPixels = DEFAULT_MAX_PIXELS }: RectifyOptions = {},
  ): RectifyStage =>
  async (input, context) => {
    const { frame, quad, focalLength } = input;
    const valid = validateQuad(quad);
    if (!valid.success) {
      return valid;
    }
    const { x: left, y: top } = frameArea(frame);
    const measured = input.proportions
      ? succeed(input.proportions)
      : measureProportions({
          quad: mapQuad(quad, ({ x, y }) => ({ x: x + left, y: y + top })),
          imageSize: fullFrameSize(frame),
          ...(focalLength !== undefined && { focalLength }),
        });
    if (!measured.success) {
      return measured;
    }
    const proportions = measured.value;
    return runOnGpu(graphics, context, async (gpu) => {
      const { maxTextureSize } = gpu.graphics.capabilities;
      const source = need(
        await fitSource(input, maxTextureSize).then((fitted) =>
          fitted
            ? succeed(fitted)
            : fail('image-too-large', `GPU limit ${maxTextureSize}`),
        ),
      );
      try {
        gpu.checkAborted();
        const size = limitSize(
          pageOutputSize(source.quad, proportions.aspectRatio),
          maxTextureSize,
          typeof maxPixels === 'function' ? maxPixels() : maxPixels,
        );
        const outputToSource = homographyBetweenQuads(
          quadFromSize(size),
          source.quad,
        );
        if (!outputToSource) {
          throw new Error('stillscan: a valid quad without a homography');
        }
        const image = gpu.upload(source.frame);
        const target = gpu.target(
          size,
          image.format === 'rgba8' ? 'rgba8' : gpu.workFormat,
        );
        gpu.graphics.draw(gpu.graphics.pass(RESAMPLE), target, {
          textures: { u_image: image },
          uniforms: { u_output_to_source: outputToSource },
        });
        const pixels = need(gpu.graphics.readPixels(target));
        const page = createFrame(
          { type: 'pixels', pixels },
          { timestamp: frame.timestamp },
        );
        // Its look is made next.
        gpu.leave(page, target);
        return { frame: page, proportions };
      } finally {
        if (source.isOwn) {
          source.frame.close();
        }
      }
    });
  };
