import { fail, succeed, type Result } from '@stillscan/core';

/** How a texture stores its pixels. The float formats can only be drawn to where the device allows it. */
export type TextureFormat = 'rgba8' | 'rgba16f' | 'rgba32f';

export type GraphicsCanvas = HTMLCanvasElement | OffscreenCanvas;

/** What the device's GPU can do. */
export interface GraphicsCapabilities {
  readonly maxTextureSize: number;
  readonly maxTextures: number;
  /** Formats that can be drawn to, tried out rather than only promised. */
  readonly renderable: Readonly<Record<TextureFormat, boolean>>;
  /** Formats that can be drawn to with `blend: 'add'`. */
  readonly blendable: Readonly<Record<TextureFormat, boolean>>;
  /** Formats that can be read with smooth filtering. */
  readonly filterable: Readonly<Record<TextureFormat, boolean>>;
}

export const TEXTURE_FORMATS: Readonly<
  Record<TextureFormat, { readonly internal: GLenum; readonly type: GLenum }>
> = {
  rgba8: { internal: 0x8058, type: 0x1401 },
  rgba16f: { internal: 0x881a, type: 0x140b },
  rgba32f: { internal: 0x8814, type: 0x1406 },
};

/** Draws to a tiny target. Some mobile drivers list an extension and then fail. */
const canRenderTo = (
  gl: WebGL2RenderingContext,
  format: TextureFormat,
): boolean => {
  const { internal, type } = TEXTURE_FORMATS[format];
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, 4, 4, 0, gl.RGBA, type, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    texture,
    0,
  );
  const isComplete =
    gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(framebuffer);
  gl.deleteTexture(texture);
  return isComplete;
};

const readCapabilities = (gl: WebGL2RenderingContext): GraphicsCapabilities => {
  // Asking for an extension is what switches it on.
  const has = (name: string): boolean => gl.getExtension(name) !== null;
  const hasFloat = has('EXT_color_buffer_float');
  const hasHalfFloat = has('EXT_color_buffer_half_float') || hasFloat;
  const hasFloatBlend = has('EXT_float_blend');
  const hasFloatFilter = has('OES_texture_float_linear');
  const rgba16f = hasHalfFloat && canRenderTo(gl, 'rgba16f');
  const rgba32f = hasFloat && canRenderTo(gl, 'rgba32f');
  return {
    maxTextureSize: Math.min(
      gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number,
    ),
    maxTextures: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) as number,
    renderable: { rgba8: true, rgba16f, rgba32f },
    blendable: { rgba8: true, rgba16f, rgba32f: rgba32f && hasFloatBlend },
    filterable: { rgba8: true, rgba16f: true, rgba32f: hasFloatFilter },
  };
};

export interface OpenContext {
  readonly gl: WebGL2RenderingContext;
  readonly canvas: GraphicsCanvas;
  readonly capabilities: GraphicsCapabilities;
}

const createCanvas = (): GraphicsCanvas =>
  typeof OffscreenCanvas === 'undefined'
    ? document.createElement('canvas')
    : new OffscreenCanvas(1, 1);

/** Opens a WebGL2 context on the given canvas, or on an invisible one. */
export const openContext = (
  canvas: GraphicsCanvas = createCanvas(),
): Result<OpenContext, 'graphics-unavailable'> => {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  }) as WebGL2RenderingContext | null;
  if (!gl) {
    return fail('graphics-unavailable', 'no WebGL2 context');
  }
  if (gl.isContextLost()) {
    return fail('graphics-unavailable', 'the WebGL2 context is already lost');
  }
  return succeed({ gl, canvas, capabilities: readCapabilities(gl) });
};
