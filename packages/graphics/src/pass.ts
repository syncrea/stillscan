import type { GpuTexture } from './texture';

/** A value for a uniform. Nine numbers are a matrix, row by row, like a `Homography`. */
export type UniformValue = number | readonly number[];

/** A compiled fragment shader that is drawn over a whole target. */
export interface Pass {
  readonly program: WebGLProgram;
  readonly uniforms: ReadonlyMap<string, UniformSlot>;
}

export interface UniformSlot {
  readonly location: WebGLUniformLocation;
  readonly type: GLenum;
}

const VERTEX_SHADER = `#version 300 es
uniform float u_flip;
out vec2 uv;
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  uv = corner;
  gl_Position = vec4((corner * 2.0 - 1.0) * vec2(1.0, u_flip), 0.0, 1.0);
}`;

/**
 * What every fragment shader starts with. Write only declarations and `main`:
 *
 * - `uv`: position in the target, 0 to 1, (0, 0) is the top left.
 * - `gl_FragCoord.xy`: the same in target pixels, pixel centres at .5
 *   (not when drawing to the canvas, which is upside down).
 * - `project(h, p)`: applies a homography to a point.
 */
const FRAGMENT_HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 uv;
out vec4 color;
vec2 project(mat3 h, vec2 p) {
  vec3 q = h * vec3(p, 1.0);
  return q.xy / q.z;
}
#line 1
`;

const compileShader = (
  gl: WebGL2RenderingContext,
  type: GLenum,
  source: string,
): WebGLShader | null => {
  const shader = gl.createShader(type);
  if (shader) {
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
  }
  return shader;
};

/** Compiles a pass. A shader that does not compile is a programming mistake and throws. */
export const compilePass = (
  gl: WebGL2RenderingContext,
  fragment: string,
): Pass => {
  const program = gl.createProgram();
  const shaders = [
    compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER),
    compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_HEADER + fragment),
  ].filter((shader) => shader !== null);
  shaders.forEach((shader) => gl.attachShader(program, shader));
  gl.linkProgram(program);
  const isLinked = gl.getProgramParameter(program, gl.LINK_STATUS) as boolean;
  // A lost context also reports "not linked", but that is not the shader's fault.
  if (!isLinked && !gl.isContextLost()) {
    const logs = shaders.map((shader) => gl.getShaderInfoLog(shader));
    throw new Error(
      `stillscan: shader failed: ${[...logs, gl.getProgramInfoLog(program)].filter(Boolean).join('\n')}`,
    );
  }
  shaders.forEach((shader) => gl.deleteShader(shader));
  return {
    program,
    uniforms: isLinked ? readUniforms(gl, program) : new Map(),
  };
};

const readUniforms = (
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
): ReadonlyMap<string, UniformSlot> => {
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  const slots = new Map<string, UniformSlot>();
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    const location = info && gl.getUniformLocation(program, info.name);
    if (info && location) {
      slots.set(info.name.replace(/\[0\]$/, ''), { location, type: info.type });
    }
  }
  return slots;
};

/** Sets one uniform according to the type the shader declares. */
export const setUniform = (
  gl: WebGL2RenderingContext,
  { location, type }: UniformSlot,
  value: UniformValue,
): void => {
  const values = typeof value === 'number' ? [value] : [...value];
  switch (type) {
    case gl.FLOAT:
      return gl.uniform1fv(location, values);
    case gl.FLOAT_VEC2:
      return gl.uniform2fv(location, values);
    case gl.FLOAT_VEC3:
      return gl.uniform3fv(location, values);
    case gl.FLOAT_VEC4:
      return gl.uniform4fv(location, values);
    case gl.FLOAT_MAT3:
      return gl.uniformMatrix3fv(location, true, values);
    case gl.INT:
    case gl.BOOL:
      return gl.uniform1iv(location, values);
    case gl.INT_VEC2:
      return gl.uniform2iv(location, values);
    default:
      throw new Error(`stillscan: uniform type ${type} is not supported`);
  }
};

export interface DrawOptions {
  readonly textures?: Readonly<Record<string, GpuTexture>>;
  readonly uniforms?: Readonly<Record<string, UniformValue>>;
  /** `add` sums onto what the target holds; `none` replaces it. */
  readonly blend?: 'none' | 'add';
}
