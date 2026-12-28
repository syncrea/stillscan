import {
  fail,
  scaling,
  succeed,
  translation,
  composeHomographies,
  type Frame,
  type Result,
} from '@stillscan/core';
import {
  createGraphics,
  toHalfFloat,
  type Graphics,
  type GraphicsCapabilities,
} from '@stillscan/graphics';
import { serveOperations } from '@stillscan/runtime';
import * as ort from 'onnxruntime-web/wasm';
import { summarize, type Timing } from './report';

const ROUNDS = 5;

export interface GraphicsReport extends GraphicsCapabilities {
  readonly renderer: string;
}

export interface MergeReport {
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  readonly upload: Timing;
  readonly mergeAndRead: Timing;
  readonly total: Timing;
}

export interface SharpnessReport {
  readonly width: number;
  readonly height: number;
  readonly onGpu: Timing;
  readonly onCpu: Timing;
}

export interface ModelInputOptions {
  /** Absolute, because a worker made from a blob has no address of its own. */
  readonly modelUrl: string;
  readonly wasmUrl: string;
}

export interface ModelReport {
  readonly input: string;
  readonly output: string;
  readonly load: number;
  readonly firstRun: number;
  readonly run: Timing;
}

/** Warps a frame and adds it, weighted by how close it is to the mean so far. */
const ACCUMULATE = `uniform sampler2D u_frame;
uniform sampler2D u_mean;
uniform mat3 u_referenceToFrame;
uniform vec2 u_size;
uniform float u_robust;
void main() {
  vec3 value = texture(u_frame, project(u_referenceToFrame, gl_FragCoord.xy) / u_size).rgb;
  vec3 away = value - texture(u_mean, uv).rgb;
  float weight = mix(1.0, 1.0 / (1.0 + 400.0 * dot(away, away)), u_robust);
  color = vec4(value * weight, weight);
}`;

const DIVIDE = `uniform sampler2D u_sum;
void main() {
  vec4 sum = texture(u_sum, uv);
  color = vec4(sum.rgb / sum.a, 1.0);
}`;

/** Mean squared gradient of 8 x 8 pixels. */
const GRADIENT = `uniform sampler2D u_frame;
float luma(ivec2 p) {
  return dot(texelFetch(u_frame, p, 0).rgb, vec3(0.299, 0.587, 0.114));
}
void main() {
  ivec2 origin = ivec2(gl_FragCoord.xy) * 8;
  float sum = 0.0;
  for (int y = 0; y < 8; y++) {
    for (int x = 0; x < 8; x++) {
      ivec2 p = origin + ivec2(x, y);
      float here = luma(p);
      vec2 g = vec2(luma(p + ivec2(1, 0)), luma(p + ivec2(0, 1))) - here;
      sum += dot(g, g);
    }
  }
  color = vec4(sum / 64.0);
}`;

const unwrap = <T>(result: Result<T>): T => {
  if (!result.success) {
    throw new Error(`${result.error.code}: ${result.error.detail ?? ''}`);
  }
  return result.value;
};

const withGraphics = <T>(use: (graphics: Graphics) => T): T => {
  const graphics = unwrap(createGraphics());
  try {
    return use(graphics);
  } finally {
    graphics.dispose();
  }
};

/** Runs something several times. The first run compiles shaders and is left out. */
const time = (run: () => void): Timing => {
  run();
  return summarize(
    Array.from({ length: ROUNDS }, () => {
      const start = performance.now();
      run();
      return performance.now() - start;
    }),
  );
};

const mergeOnce = (
  graphics: Graphics,
  frames: readonly Frame[],
): { readonly upload: number; readonly mergeAndRead: number } => {
  const [{ width, height }] = frames;
  const start = performance.now();
  const textures = frames.map((frame) => unwrap(graphics.upload(frame)));
  // One pixel read makes the GPU finish, otherwise only the queueing is timed.
  const probe = unwrap(graphics.createTarget({ width: 1, height: 1 }));
  textures.forEach((texture) =>
    graphics.draw(graphics.pass(DIVIDE), probe, {
      textures: { u_sum: texture },
    }),
  );
  unwrap(graphics.readPixels(probe));
  const uploaded = performance.now();

  const sum = unwrap(
    graphics.createTarget({ width, height, format: 'rgba16f' }),
  );
  const mean = unwrap(
    graphics.createTarget({ width, height, format: 'rgba16f' }),
  );
  const robustSum = unwrap(
    graphics.createTarget({ width, height, format: 'rgba16f' }),
  );
  const result = unwrap(graphics.createTarget({ width, height }));
  // First a plain mean, then again with outliers weighted down.
  [
    { target: sum, robust: 0, next: mean },
    { target: robustSum, robust: 1, next: result },
  ].forEach(({ target, robust, next }) => {
    textures.forEach((texture, i) => {
      const small = 1 + i * 1e-4;
      graphics.draw(graphics.pass(ACCUMULATE), target, {
        textures: { u_frame: texture, u_mean: robust ? mean : probe },
        uniforms: {
          u_referenceToFrame: composeHomographies(
            scaling(small),
            translation(i * 0.3, i * -0.2),
          ),
          u_size: [width, height],
          u_robust: robust,
        },
        blend: 'add',
      });
    });
    graphics.draw(graphics.pass(DIVIDE), next, { textures: { u_sum: target } });
  });
  unwrap(graphics.readPixels(result));
  const done = performance.now();
  graphics.free(...textures, probe, sum, mean, robustSum, result);
  return { upload: uploaded - start, mergeAndRead: done - uploaded };
};

const readOnCpu = (frame: Frame): void => {
  const { content } = frame;
  if (content.type === 'pixels') {
    throw new Error('expected a camera frame');
  }
  const scale = Math.min(1, 1024 / Math.max(frame.width, frame.height));
  const width = Math.round(frame.width * scale);
  const height = Math.round(frame.height * scale);
  const context = new OffscreenCanvas(width, height).getContext('2d', {
    willReadFrequently: true,
  });
  if (!context) {
    throw new Error('no 2D canvas');
  }
  context.drawImage(
    content.type === 'bitmap' ? content.bitmap : content.videoFrame,
    0,
    0,
    width,
    height,
  );
  const { data } = context.getImageData(0, 0, width, height);
  let sum = 0;
  for (let i = 1; i < data.length - width * 4; i += 4) {
    sum += (data[i + 4] - data[i]) ** 2 + (data[i + width * 4] - data[i]) ** 2;
  }
  if (!Number.isFinite(sum)) {
    throw new Error('no sharpness');
  }
};

const handlers = {
  graphics: async (): Promise<Result<GraphicsReport>> => {
    const opened = createGraphics();
    if (!opened.success) {
      return opened;
    }
    const { gl, capabilities, dispose } = opened.value;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(
      gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
    );
    dispose();
    return succeed({ renderer, ...capabilities });
  },

  merge: async ({
    frames,
  }: {
    readonly frames: readonly Frame[];
  }): Promise<Result<MergeReport>> =>
    withGraphics((graphics) => {
      if (!graphics.capabilities.renderable.rgba16f) {
        return fail('graphics-unavailable', 'cannot draw to half floats');
      }
      mergeOnce(graphics, frames);
      const runs = Array.from({ length: ROUNDS }, () =>
        mergeOnce(graphics, frames),
      );
      return succeed({
        frames: frames.length,
        width: frames[0].width,
        height: frames[0].height,
        upload: summarize(runs.map(({ upload }) => upload)),
        mergeAndRead: summarize(runs.map(({ mergeAndRead }) => mergeAndRead)),
        total: summarize(
          runs.map(({ upload, mergeAndRead }) => upload + mergeAndRead),
        ),
      });
    }),

  sharpness: async ({
    frame,
  }: {
    readonly frame: Frame;
  }): Promise<Result<SharpnessReport>> =>
    withGraphics((graphics) => {
      const { width, height } = frame;
      const onGpu = time(() => {
        const texture = unwrap(graphics.upload(frame, 'nearest'));
        const target = unwrap(
          graphics.createTarget({
            width: Math.floor(width / 8),
            height: Math.floor(height / 8),
            format: 'rgba16f',
          }),
        );
        graphics.draw(graphics.pass(GRADIENT), target, {
          textures: { u_frame: texture },
        });
        unwrap(graphics.readFloats(target));
        graphics.free(texture, target);
      });
      return succeed({
        width,
        height,
        onGpu,
        onCpu: time(() => readOnCpu(frame)),
      });
    }),

  model: async ({
    modelUrl,
    wasmUrl,
  }: ModelInputOptions): Promise<Result<ModelReport>> => {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = { wasm: wasmUrl };
    const start = performance.now();
    const response = await fetch(modelUrl);
    if (!response.ok) {
      return fail('model-load-failed', `HTTP ${response.status}`);
    }
    const session = await ort.InferenceSession.create(
      await response.arrayBuffer(),
      { executionProviders: ['wasm'] },
    );
    const load = performance.now() - start;
    const [input] = session.inputMetadata;
    const [output] = session.outputMetadata;
    if (!input.isTensor || !output.isTensor) {
      return fail('model-invalid', 'expected tensors');
    }
    // DocAligner's shape where the model leaves a dimension open.
    const shape = input.shape.map((size, i) =>
      typeof size === 'number' && size > 0 ? size : [1, 3, 256, 256][i],
    );
    const values = Float32Array.from(
      { length: shape.reduce((product, size) => product * size, 1) },
      (_, i) => (i % 255) / 255,
    );
    const tensor =
      input.type === 'float16'
        ? new ort.Tensor(
            'float16',
            Uint16Array.from(values, toHalfFloat),
            shape,
          )
        : new ort.Tensor('float32', values, shape);
    const times: number[] = [];
    for (let i = 0; i < 21; i++) {
      const before = performance.now();
      const results = await session.run({ [input.name]: tensor });
      times.push(performance.now() - before);
      Object.values(results).forEach((result) => result.dispose());
    }
    await session.release();
    return succeed({
      input: `${input.name} ${input.type} ${shape.join('x')}`,
      output: `${output.name} ${output.type} ${output.shape.join('x')}`,
      load: Math.round(load),
      firstRun: Math.round(times[0]),
      run: summarize(times.slice(1)),
    });
  },
};

export type LabOperations = typeof handlers;

serveOperations(handlers);
