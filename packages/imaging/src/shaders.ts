import { COLOUR_GLSL } from './colour';

const HEADER = `
uniform sampler2D u_image;
${COLOUR_GLSL}
vec3 at(ivec2 p) {
  return texelFetch(u_image, clamp(p, ivec2(0), textureSize(u_image, 0) - 1), 0).rgb;
}`;

const pointwise = (body: string): string => `${HEADER}
${body}`;

/** Mean colour and darkest luminance of the pixels under each thumbnail pixel, as square roots of linear light. */
export const THUMBNAIL = `${HEADER}
void main() {
  vec2 scale = vec2(textureSize(u_image, 0)) / (gl_FragCoord.xy / uv);
  ivec2 first = ivec2(floor((gl_FragCoord.xy - 0.5) * scale));
  ivec2 end = max(ivec2(floor((gl_FragCoord.xy + 0.5) * scale)), first + 1);
  vec3 sum = vec3(0.0);
  float darkest = 1.0;
  for (int y = first.y; y < end.y; y++) {
    for (int x = first.x; x < end.x; x++) {
      vec3 c = toLinear(at(ivec2(x, y)));
      sum += c;
      darkest = min(darkest, dot(c, LUMA));
    }
  }
  ivec2 size = end - first;
  color = sqrt(vec4(sum / float(size.x * size.y), darkest));
}`;

/** `u_gain` holds the factor that brings paper to its well-lit colour. */
export const EVEN_LIGHT = pointwise(`
uniform sampler2D u_gain;
uniform float u_strength;
void main() {
  vec3 gain = pow(clamp(texture(u_gain, uv).rgb, 0.1, 10.0), vec3(u_strength));
  color = vec4(toEncoded(toLinear(at(ivec2(gl_FragCoord.xy))) * gain), 1.0);
}`);

export const WHITE_BALANCE = pointwise(`
uniform vec3 u_gains;
void main() {
  color = vec4(toEncoded(toLinear(at(ivec2(gl_FragCoord.xy))) * u_gains), 1.0);
}`);

export const GREY = pointwise(`
void main() {
  float level = dot(toLinear(at(ivec2(gl_FragCoord.xy))), LUMA);
  color = vec4(toEncoded(vec3(level)), 1.0);
}`);

/** The same line for all channels, so a colour keeps its hue. */
export const CONTRAST = pointwise(`
uniform float u_black;
uniform float u_white;
void main() {
  vec3 c = at(ivec2(gl_FragCoord.xy));
  color = vec4(clamp((c - u_black) / (u_white - u_black), 0.0, 1.0), 1.0);
}`);

/**
 * Unsharp mask on the brightness. Differences as small as the noise are left
 * alone, and a pixel may go only a little beyond its neighbours, so no halos appear.
 */
export const SHARPEN = `${HEADER}
uniform float u_amount;
uniform float u_noise;
uniform float u_deviation;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int radius = int(ceil(2.0 * u_deviation));
  float sum = 0.0;
  float total = 0.0;
  float low = 1e3;
  float high = 0.0;
  for (int y = -radius; y <= radius; y++) {
    for (int x = -radius; x <= radius; x++) {
      float level = dot(at(p + ivec2(x, y)), LUMA);
      float w = exp(-float(x * x + y * y) / (2.0 * u_deviation * u_deviation));
      sum += w * level;
      total += w;
      if (max(abs(x), abs(y)) <= 1) {
        low = min(low, level);
        high = max(high, level);
      }
    }
  }
  vec3 c = at(p);
  float level = dot(c, LUMA);
  float detail = level - sum / total;
  float gain = u_amount * smoothstep(u_noise, 3.0 * u_noise, abs(detail));
  float room = 0.15 * (high - low);
  float sharp = clamp(level + gain * detail, low - room, high + room);
  color = vec4(max(c + sharp - level, 0.0), 1.0);
}`;

/** Coloured print can be as bright as paper to the eye, but not in every channel. Paper is 1. */
const PRINT_GLSL = `
uniform float u_paper;
float printLevel(vec3 c) {
  return (0.5 * dot(c, LUMA) + 0.5 * min(c.r, min(c.g, c.b))) / u_paper;
}`;

export const BACKGROUND_SHRINK = `${HEADER}
${PRINT_GLSL}
uniform int u_shrink;
void main() {
  ivec2 first = ivec2(gl_FragCoord.xy) * u_shrink;
  float sum = 0.0;
  for (int y = 0; y < u_shrink; y++) {
    for (int x = 0; x < u_shrink; x++) {
      sum += printLevel(at(first + ivec2(x, y)));
    }
  }
  color = vec4(vec3(sum / float(u_shrink * u_shrink)), 1.0);
}`;

const extreme = (pick: 'min' | 'max'): string => `${HEADER}
uniform ivec2 u_direction;
uniform int u_reach;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float level = at(p).r;
  for (int i = -u_reach; i <= u_reach; i++) {
    level = ${pick}(level, at(p + i * u_direction).r);
  }
  color = vec4(vec3(level), 1.0);
}`;

export const BACKGROUND_FILL = extreme('max');
export const BACKGROUND_ERODE = extreme('min');

/**
 * Black where a pixel is darker than half of what the darkest print nearby is,
 * measured against its background. A field lighter than `FIELD` is background
 * itself and turns white; a darker one is measured against paper, so it turns
 * black and its light text stays.
 */
export const THRESHOLD = `${HEADER}
${PRINT_GLSL}
uniform sampler2D u_background;
uniform float u_floor;
uniform float u_scale;
uniform int u_reach;
const float FIELD = 0.33;
float smoothed(ivec2 p) {
  float sum = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      sum += float((2 - abs(x)) * (2 - abs(y))) * printLevel(at(p + ivec2(x, y)));
    }
  }
  return sum / 16.0;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float background = texture(u_background, uv).r;
  if (background < FIELD) background = 1.0;
  float darkest = 1.0;
  for (int y = -u_reach; y <= u_reach; y++) {
    for (int x = -u_reach; x <= u_reach; x++) {
      darkest = min(darkest, printLevel(at(p + ivec2(x, y))));
    }
  }
  float depth = 1.0 - darkest / background;
  // The noise does not get smaller with the background, so in a darker field it weighs more.
  float noise = u_floor * (2.5 - 1.5 * background) / background;
  float limit = min(max(0.5 * depth, noise), 0.45) * u_scale;
  float isBlack = step(limit, 1.0 - smoothed(p) / background);
  color = vec4(vec3(1.0 - isBlack), 1.0);
}`;

/** Rounds to eight bits with a dither below one step, which leaves whole steps, black and white untouched. */
export const FINISH = `${HEADER}
float hash(uvec2 p) {
  uint h = p.x * 0x9e3779b1u ^ (p.y * 0x85ebca77u + 0x3c6ef372u);
  h = (h ^ (h >> 15)) * 0x2c1b3c6du;
  h = (h ^ (h >> 12)) * 0x297a2d39u;
  return float((h ^ (h >> 15)) >> 12) / 1048576.0;
}
void main() {
  vec3 c = clamp(at(ivec2(gl_FragCoord.xy)), 0.0, 1.0) * 255.0;
  float dither = 0.98 * (hash(uvec2(gl_FragCoord.xy)) - 0.5);
  color = vec4(floor(c + 0.5 + dither) / 255.0, 1.0);
}`;
