/** Ways to get a few numbers out of a full camera frame, each timed as a whole. For the speed page. */
import {
  createFrame,
  createPlaneReader,
  fail,
  shrinkPlanes,
  succeed,
  type CameraPlanes,
  type Frame,
  type Rect,
  type Result,
  type Size,
} from '@stillscan/core';
import { breathe } from '@stillscan/fusion';
import type { Graphics, RenderTarget } from '@stillscan/graphics';

/** What a way took and saw. The brightness shows that all of them read the same picture. */
export interface WayReport {
  readonly milliseconds: number;
  /** 0 to 255. */
  readonly brightness: number;
}

export type Way = (
  frame: Frame,
  area: Rect,
  graphics: Graphics,
) => Promise<Result<WayReport, 'capture-failed'>>;

/** Pixels that the score stage samples. */
const SAMPLED_PIXELS = 700_000;

/** Long side of the picture that the detection starts from. */
const SMALL_SIDE = 640;

/** The two strips that the score stage reads: every n-th row, and every n-th column. */
const stripSizes = ({ width, height }: Size): readonly [Size, Size] => {
  const squeeze = Math.max(1, (2 * width * height) / SAMPLED_PIXELS);
  return [
    { width, height: Math.max(1, Math.round(height / squeeze)) },
    { width: Math.max(1, Math.round(width / squeeze)), height },
  ];
};

const smallSize = ({ width, height }: Size): Size => {
  const scale = Math.min(1, SMALL_SIDE / Math.max(width, height));
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
};

const sourceOf = ({ content }: Frame): VideoFrame | ImageBitmap => {
  if (content.type === 'pixels') {
    throw new Error('expected a camera frame');
  }
  return content.type === 'bitmap' ? content.bitmap : content.videoFrame;
};

const meanOf = (data: ArrayLike<number>, step: number): number => {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += step) {
    sum += data[i];
    count++;
  }
  return sum / Math.max(count, 1);
};

const timed = async (
  work: () => number | Promise<number>,
): Promise<Result<WayReport, 'capture-failed'>> => {
  const start = performance.now();
  const brightness = await work();
  return succeed({ milliseconds: performance.now() - start, brightness });
};

const readPlanes = createPlaneReader();

let canvas: OffscreenCanvas | undefined;

/** Draws a part of a picture small and reads it back, as the SDK does. Returns the mean of green. */
const readWithCanvas = (
  source: VideoFrame | ImageBitmap,
  { x, y, width, height }: Rect,
  size: Size,
  isSmooth: boolean,
): number => {
  canvas ??= new OffscreenCanvas(1, 1);
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d', {
    alpha: false,
    willReadFrequently: true,
  });
  if (!context) {
    throw new Error('no 2D canvas');
  }
  context.imageSmoothingEnabled = isSmooth;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, x, y, width, height, 0, 0, size.width, size.height);
  const { data } = context.getImageData(0, 0, size.width, size.height);
  return meanOf(data.subarray(1), 4);
};

const crop = (
  source: VideoFrame | ImageBitmap,
  { x, y, width, height }: Rect,
): Promise<ImageBitmap> => createImageBitmap(source, x, y, width, height);

const whole = ({ width, height }: Size): Rect => ({
  x: 0,
  y: 0,
  width,
  height,
});

/** Picks single pixels, like `nearest` in the SDK. */
const PICK = `uniform sampler2D u_frame;
uniform vec4 u_area;
uniform vec2 u_size;
void main() {
  color = texelFetch(u_frame, ivec2(u_area.xy + floor(gl_FragCoord.xy * u_area.zw / u_size)), 0);
}`;

/** Mean of 6 x 6 samples per pixel: about what a good canvas does at this scale. */
const SHRINK = `uniform sampler2D u_frame;
uniform vec4 u_area;
uniform vec2 u_size;
void main() {
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 9; i++) {
    vec2 offset = (vec2(float(i % 3), float(i / 3)) - 1.0) / 3.0;
    vec2 p = u_area.xy + (gl_FragCoord.xy + offset) * u_area.zw / u_size;
    sum += texture(u_frame, p / vec2(textureSize(u_frame, 0)));
  }
  color = sum / 9.0;
}`;

const need = <T>(result: Result<T>): T => {
  if (!result.success) {
    throw new Error(`${result.error.code}: ${result.error.detail ?? ''}`);
  }
  return result.value;
};

/** Reads a target without blocking the thread: into a buffer on the GPU, and out of it once a fence has passed. */
const readLater = async (
  { gl }: Graphics,
  { framebuffer, width, height }: RenderTarget,
): Promise<Uint8Array> => {
  const data = new Uint8Array(width * height * 4);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, data.length, gl.STREAM_READ);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  const giveUp = performance.now() + 2000;
  while (
    fence &&
    gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED &&
    performance.now() < giveUp
  ) {
    await breathe();
  }
  gl.deleteSync(fence);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
  gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.deleteBuffer(buffer);
  return data;
};

const readWithGpu = async (
  graphics: Graphics,
  source: Frame,
  { x, y, width, height }: Rect,
  shader: string,
  sizes: readonly Size[],
  isLater: boolean,
): Promise<number> => {
  const texture = need(graphics.upload(source));
  const targets = sizes.map((size) => need(graphics.createTarget(size)));
  try {
    targets.forEach((target) =>
      graphics.draw(graphics.pass(shader), target, {
        textures: { u_frame: texture },
        uniforms: {
          u_area: [x, y, width, height],
          u_size: [target.width, target.height],
        },
      }),
    );
    const means: number[] = [];
    for (const target of targets) {
      const data = isLater
        ? await readLater(graphics, target)
        : need(graphics.readPixels(target)).data;
      means.push(meanOf(data.subarray(1), 4));
    }
    return means.reduce((sum, value) => sum + value, 0) / means.length;
  } finally {
    graphics.free(texture, ...targets);
  }
};

const readStrips = (source: VideoFrame | ImageBitmap, area: Rect): number => {
  const [rows, columns] = stripSizes(area).map((size) =>
    readWithCanvas(source, area, size, false),
  );
  return (rows + columns) / 2;
};

/** The formats whose first plane is the brightness. */
const HAS_BRIGHTNESS_PLANE = /^(NV12|I420|I422|I444)/;

/** Ways to get the brightness along the strips that the sharpness is measured on. */
export const STRIP_WAYS = {
  'bitmap, then canvas (today)': async (frame, area) =>
    timed(async () => {
      const bitmap = await crop(sourceOf(frame), area);
      const brightness = readStrips(bitmap, whole(area));
      bitmap.close();
      return brightness;
    }),
  'canvas from the camera frame': async (frame, area) =>
    timed(() => readStrips(sourceOf(frame), area)),
  'copyTo, brightness plane': async (frame, area) => {
    const source = sourceOf(frame);
    if (
      !(source instanceof VideoFrame) ||
      !HAS_BRIGHTNESS_PLANE.test(source.format ?? '')
    ) {
      return fail(
        'capture-failed',
        `the frame's format is ${source instanceof VideoFrame ? String(source.format) : 'a bitmap'}`,
      );
    }
    return timed(async () => {
      // Colours have half the resolution, so the corners have to be even.
      const rect = {
        x: area.x & ~1,
        y: area.y & ~1,
        width: area.width & ~1,
        height: area.height & ~1,
      };
      const data = new Uint8Array(source.allocationSize({ rect }));
      const [{ offset, stride }] = await source.copyTo(data, { rect });
      const means = stripSizes(rect).map((size) => {
        let sum = 0;
        for (let row = 0; row < size.height; row++) {
          const start =
            offset +
            Math.floor(((row + 0.5) * rect.height) / size.height) * stride;
          for (let column = 0; column < size.width; column++) {
            sum +=
              data[
                start + Math.floor(((column + 0.5) * rect.width) / size.width)
              ];
          }
        }
        return sum / (size.width * size.height);
      });
      return (means[0] + means[1]) / 2;
    });
  },
  'WebGL from the camera frame': async (frame, area, graphics) =>
    timed(() =>
      readWithGpu(graphics, frame, area, PICK, stripSizes(area), false),
    ),
  'WebGL, read behind a fence': async (frame, area, graphics) =>
    timed(() =>
      readWithGpu(graphics, frame, area, PICK, stripSizes(area), true),
    ),
  'bitmap, then WebGL': async (frame, area, graphics) =>
    timed(async () => {
      const bitmap = createFrame({
        type: 'bitmap',
        bitmap: await crop(sourceOf(frame), area),
      });
      try {
        return await readWithGpu(
          graphics,
          bitmap,
          whole(area),
          PICK,
          stripSizes(area),
          false,
        );
      } finally {
        bitmap.close();
      }
    }),
} as const satisfies Readonly<Record<string, Way>>;

/** Ways to get the small picture that the detection starts from. */
export const SHRINK_WAYS = {
  'canvas (today)': async (frame) =>
    timed(() =>
      readWithCanvas(sourceOf(frame), whole(frame), smallSize(frame), true),
    ),
  WebGL: async (frame, _, graphics) =>
    timed(() =>
      readWithGpu(
        graphics,
        frame,
        whole(frame),
        SHRINK,
        [smallSize(frame)],
        false,
      ),
    ),
  'copyTo, then the CPU': async (frame) => {
    let planes: CameraPlanes | undefined;
    const result = await timed(async () => {
      planes = await readPlanes(frame, whole(frame));
      return planes
        ? meanOf(shrinkPlanes(planes, smallSize(frame)).data.subarray(1), 4)
        : 0;
    });
    return planes
      ? result
      : fail('capture-failed', 'the frame has no planes to copy');
  },
  'createImageBitmap with a size': async (frame) =>
    timed(async () => {
      const size = smallSize(frame);
      const bitmap = await createImageBitmap(sourceOf(frame), {
        resizeWidth: size.width,
        resizeHeight: size.height,
        resizeQuality: 'medium',
      });
      const brightness = readWithCanvas(bitmap, whole(size), size, false);
      bitmap.close();
      return brightness;
    }),
} as const satisfies Readonly<Record<string, Way>>;

export type StripWay = keyof typeof STRIP_WAYS;
export type ShrinkWay = keyof typeof SHRINK_WAYS;
