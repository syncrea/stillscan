import {
  fail,
  succeed,
  type Frame,
  type PixelImage,
  type Rect,
  type Result,
  type Size,
} from '@stillscan/core';
import {
  openContext,
  type GraphicsCanvas,
  type GraphicsCapabilities,
} from './context';
import { toHalfFloat } from './half-float';
import { compilePass, setUniform, type DrawOptions, type Pass } from './pass';
import {
  createTarget,
  uploadTexture,
  type GpuTexture,
  type RenderTarget,
  type TextureFilter,
  type TextureOptions,
} from './texture';

type LostOrFull = 'graphics-lost' | 'out-of-memory';

/**
 * A WebGL2 context with just enough around it to run image steps as fullscreen
 * passes. Everything it hands out is freed by `dispose()` at the latest.
 *
 * **Losing the GPU.** A phone may take the context away at any time. Drawing
 * then does nothing, as WebGL defines it, and `check` and the read functions
 * return `graphics-lost`. So a stage can run its passes without looking and
 * only has to handle the final read. A lost `Graphics` never comes back; get a
 * new one from `createGraphicsProvider`.
 */
export interface Graphics {
  readonly gl: WebGL2RenderingContext;
  readonly canvas: GraphicsCanvas;
  readonly capabilities: GraphicsCapabilities;
  readonly isLost: () => boolean;
  /** Copies a frame to the GPU. The frame is only borrowed. */
  readonly upload: (
    frame: Frame,
    filter?: TextureFilter,
  ) => Result<GpuTexture, 'image-too-large'>;
  /** Makes an empty (transparent black) target. Throws for a format that `capabilities.renderable` rules out. */
  readonly createTarget: (
    options: TextureOptions,
  ) => Result<RenderTarget, 'image-too-large'>;
  /** Compiles a fragment shader, or returns the one compiled before from the same source. */
  readonly pass: (fragment: string) => Pass;
  /** Runs a pass over the whole target, or over the canvas when it is `null`. */
  readonly draw: (
    pass: Pass,
    target: RenderTarget | null,
    options?: DrawOptions,
  ) => void;
  /** Frees textures and targets before `dispose()` does. */
  readonly free: (...textures: readonly GpuTexture[]) => void;
  /** Tells whether everything so far worked. Waits for the GPU's error state, so call it once per stage. */
  readonly check: () => Result<undefined, LostOrFull>;
  /** Reads an `rgba8` or `rgba16f` target into memory. Waits for the GPU. */
  readonly readPixels: (
    target: RenderTarget,
    area?: Rect,
  ) => Result<PixelImage, LostOrFull>;
  /** Reads a float target as plain numbers, four per pixel. Waits for the GPU. */
  readonly readFloats: (
    target: RenderTarget,
    area?: Rect,
  ) => Result<Float32Array<ArrayBuffer>, LostOrFull>;
  /** Frees everything, including the context. */
  readonly dispose: () => void;
}

const isTarget = (texture: GpuTexture): texture is RenderTarget =>
  'framebuffer' in texture;

/** Opens a context on the given canvas, or on an invisible one. Works in a worker. */
export const createGraphics = (
  canvas?: GraphicsCanvas,
): Result<Graphics, 'graphics-unavailable'> => {
  const opened = openContext(canvas);
  if (!opened.success) {
    return opened;
  }
  const { gl, capabilities } = opened.value;
  const passes = new Map<string, Pass>();
  const textures = new Set<GpuTexture>();
  const vertexArray = gl.createVertexArray();
  let isDisposed = false;

  const isLost = (): boolean => isDisposed || gl.isContextLost();

  const keep = <T extends GpuTexture>(texture: T): T => {
    textures.add(texture);
    return texture;
  };

  const fits = ({ width, height }: Size): boolean =>
    Math.max(width, height) <= capabilities.maxTextureSize;

  const check: Graphics['check'] = () => {
    if (isLost()) {
      return fail('graphics-lost');
    }
    const error = gl.getError();
    if (error === gl.OUT_OF_MEMORY) {
      return fail('out-of-memory', 'GPU');
    }
    if (error === gl.CONTEXT_LOST_WEBGL) {
      return fail('graphics-lost');
    }
    if (error !== gl.NO_ERROR) {
      throw new Error(`stillscan: WebGL error 0x${error.toString(16)}`);
    }
    return succeed(undefined);
  };

  const free: Graphics['free'] = (...freed) => {
    freed.forEach((texture) => {
      if (textures.delete(texture)) {
        gl.deleteTexture(texture.texture);
        if (isTarget(texture)) {
          gl.deleteFramebuffer(texture.framebuffer);
        }
      }
    });
  };

  const draw: Graphics['draw'] = (
    { program, uniforms: slots },
    target,
    { textures: inputs = {}, uniforms = {}, blend = 'none' } = {},
  ) => {
    if (isLost()) {
      return;
    }
    const names = Object.keys(inputs);
    if (names.length > capabilities.maxTextures) {
      throw new Error(`stillscan: ${names.length} textures in one pass`);
    }
    if (target && Object.values(inputs).includes(target)) {
      throw new Error('stillscan: a pass cannot read its own target');
    }
    if (blend === 'add' && target && !capabilities.blendable[target.format]) {
      throw new Error(`stillscan: cannot blend into ${target.format}`);
    }
    gl.useProgram(program);
    gl.bindVertexArray(vertexArray);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(
      0,
      0,
      target?.width ?? gl.drawingBufferWidth,
      target?.height ?? gl.drawingBufferHeight,
    );
    names.forEach((name, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, inputs[name].texture);
      const slot = slots.get(name);
      if (slot) {
        gl.uniform1i(slot.location, unit);
      }
    });
    // A uniform the shader does not use is dropped by the compiler, so an
    // unknown name is not reported.
    Object.entries({ ...uniforms, u_flip: target ? 1 : -1 }).forEach(
      ([name, value]) => {
        const slot = slots.get(name);
        if (slot) {
          setUniform(gl, slot, value);
        }
      },
    );
    if (blend === 'add') {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
    } else {
      gl.disable(gl.BLEND);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const read = <T extends Uint8Array | Uint16Array | Float32Array>(
    target: RenderTarget,
    { x, y, width, height }: Rect,
    type: GLenum,
    data: T,
  ): Result<T, LostOrFull> => {
    const before = check();
    if (!before.success) {
      return before;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.readPixels(x, y, width, height, gl.RGBA, type, data);
    const after = check();
    return after.success ? succeed(data) : after;
  };

  /** Half floats can be read directly on most GPUs. The others only promise floats. */
  const readHalfFloats = (
    target: RenderTarget,
    area: Rect,
  ): Result<Uint16Array<ArrayBuffer>, LostOrFull> => {
    const length = area.width * area.height * 4;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    const isDirect =
      gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE) === gl.HALF_FLOAT &&
      gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT) === gl.RGBA;
    if (isDirect) {
      return read(target, area, gl.HALF_FLOAT, new Uint16Array(length));
    }
    const floats = read(target, area, gl.FLOAT, new Float32Array(length));
    return floats.success
      ? succeed(Uint16Array.from(floats.value, toHalfFloat))
      : floats;
  };

  const wholeOf = ({ width, height }: Size): Rect => ({
    x: 0,
    y: 0,
    width,
    height,
  });

  return succeed({
    gl,
    canvas: opened.value.canvas,
    capabilities,
    isLost,
    upload: (frame, filter = 'linear') =>
      fits(frame)
        ? succeed(keep(uploadTexture(gl, frame, filter)))
        : fail('image-too-large', `GPU limit ${capabilities.maxTextureSize}`),
    createTarget: (options) => {
      const { format = 'rgba8' } = options;
      if (!capabilities.renderable[format]) {
        throw new Error(`stillscan: this GPU cannot draw to ${format}`);
      }
      return fits(options)
        ? succeed(keep(createTarget(gl, options)))
        : fail('image-too-large', `GPU limit ${capabilities.maxTextureSize}`);
    },
    pass: (fragment) => {
      const known = passes.get(fragment);
      if (known) {
        return known;
      }
      const pass = compilePass(gl, fragment);
      passes.set(fragment, pass);
      return pass;
    },
    draw,
    free,
    check,
    readPixels: (target, area = wholeOf(target)) => {
      const { width, height } = area;
      if (target.format === 'rgba32f') {
        throw new Error('stillscan: use readFloats for rgba32f targets');
      }
      if (target.format === 'rgba16f') {
        const halves = readHalfFloats(target, area);
        return halves.success
          ? succeed({ format: 'rgba16f', width, height, data: halves.value })
          : halves;
      }
      const data = new Uint8ClampedArray(width * height * 4);
      const bytes = read(
        target,
        area,
        gl.UNSIGNED_BYTE,
        new Uint8Array(data.buffer),
      );
      return bytes.success
        ? succeed({ format: 'rgba8', width, height, data })
        : bytes;
    },
    readFloats: (target, area = wholeOf(target)) => {
      if (target.format === 'rgba8') {
        throw new Error('stillscan: use readPixels for rgba8 targets');
      }
      return read(
        target,
        area,
        gl.FLOAT,
        new Float32Array(area.width * area.height * 4),
      );
    },
    dispose: () => {
      if (isDisposed) {
        return;
      }
      free(...textures);
      passes.forEach(({ program }) => gl.deleteProgram(program));
      gl.deleteVertexArray(vertexArray);
      // Browsers allow only a few contexts at once; do not wait for garbage collection.
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      isDisposed = true;
    },
  });
};

export interface GraphicsProvider {
  /** The current context, or a new one when there is none yet or the GPU was lost. */
  readonly get: () => Result<Graphics, 'graphics-unavailable'>;
  /** How many contexts were taken away. After the first it is wise to ask for less memory. */
  readonly losses: () => number;
  readonly dispose: () => void;
}

/** Shares one context between stages and replaces it after a loss. Do not keep what `get` returns between calls. */
export const createGraphicsProvider = (): GraphicsProvider => {
  let current: Graphics | undefined;
  let losses = 0;
  const noteLoss = (): void => {
    if (current?.isLost()) {
      losses++;
      current.dispose();
      current = undefined;
    }
  };
  const dispose = (): void => {
    current?.dispose();
    current = undefined;
  };
  return {
    get: () => {
      noteLoss();
      if (current) {
        return succeed(current);
      }
      const created = createGraphics();
      if (created.success) {
        current = created.value;
      }
      return created;
    },
    losses: () => {
      noteLoss();
      return losses;
    },
    dispose,
  };
};
