import {
  drawToCanvas,
  type Frame,
  type PixelImage,
  type Size,
} from '@stillscan/core';
import { TEXTURE_FORMATS, type TextureFormat } from './context';

export type TextureFilter = 'nearest' | 'linear';

/** An image on the GPU. Row 0 is the top row. */
export interface GpuTexture extends Size {
  readonly texture: WebGLTexture;
  readonly format: TextureFormat;
}

/** A texture that can be drawn to. */
export interface RenderTarget extends GpuTexture {
  readonly framebuffer: WebGLFramebuffer;
}

export interface TextureOptions extends Size {
  readonly format?: TextureFormat;
  readonly filter?: TextureFilter;
}

const bindNewTexture = (
  gl: WebGL2RenderingContext,
  filter: TextureFilter,
): WebGLTexture => {
  const texture = gl.createTexture();
  const mode = filter === 'linear' ? gl.LINEAR : gl.NEAREST;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mode);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mode);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
};

const pixelView = (pixels: PixelImage): Uint8Array | Uint16Array =>
  pixels.format === 'rgba8'
    ? // Typed arrays of the clamped kind are not accepted by every browser.
      new Uint8Array(
        pixels.data.buffer,
        pixels.data.byteOffset,
        pixels.data.length,
      )
    : pixels.data;

/** Copies a frame to a new texture. The frame stays with its owner. */
export const uploadTexture = (
  gl: WebGL2RenderingContext,
  frame: Frame,
  filter: TextureFilter,
): GpuTexture => {
  const { width, height, content } = frame;
  const format: TextureFormat =
    content.type === 'pixels' ? content.pixels.format : 'rgba8';
  const { internal, type } = TEXTURE_FORMATS[format];
  const texture = bindNewTexture(gl, filter);
  // Take the values as they are: no flipping, no colour conversion.
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  if (content.type === 'pixels') {
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      internal,
      width,
      height,
      0,
      gl.RGBA,
      type,
      pixelView(content.pixels),
    );
  } else {
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      internal,
      gl.RGBA,
      type,
      content.type === 'bitmap'
        ? content.bitmap
        : content.turn
          ? drawToCanvas(
              { content, width, height },
              { x: 0, y: 0, width, height },
            )
          : content.videoFrame,
    );
  }
  return { texture, width, height, format };
};

/** Allocates an empty texture and makes it drawable. */
export const createTarget = (
  gl: WebGL2RenderingContext,
  { width, height, format = 'rgba8', filter = 'linear' }: TextureOptions,
): RenderTarget => {
  const { internal } = TEXTURE_FORMATS[format];
  const texture = bindNewTexture(gl, filter);
  gl.texStorage2D(gl.TEXTURE_2D, 1, internal, width, height);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    texture,
    0,
  );
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  return { texture, framebuffer, width, height, format };
};
