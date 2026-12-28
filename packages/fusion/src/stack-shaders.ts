/** Side of the squares in which frames are compared with each other, in pixels. */
export const REDUCTION = 4;

/**
 * Small copies that are kept to find out what most frames agree on. By then
 * the matter is settled, so later frames are only compared with the outcome.
 */
export const MAX_COPIES = 9;

/** Difference in brightness from which on two frames show different things, 0 to 1. */
const DISPUTE = 0.08;

/** By how many frames the majority has to win before a spot counts as settled. */
const MAJORITY = 3;

/** Spots per side at which the brightness of the frames is compared. */
export const SPOTS = 32;

/** Cells per side in which noise and sharpness are read. */
export const CELLS = 64;

/** Factor on the energies that are read back. */
export const ENERGY_SCALE = 1024;

/** 1 where a position lies safely inside a frame, 0 outside, with a soft edge, so no seam shows where a frame ends. */
const COVERAGE = `
float coverage(vec2 p, vec2 size) {
  vec2 inside = min(p, size - p);
  return smoothstep(1.0, 12.0, min(inside.x, inside.y));
}`;

/** A small, aligned copy of a frame. Averaging 4 x 4 pixels takes most of the noise away. */
export const REDUCE = `uniform sampler2D u_frame;
uniform mat3 u_referenceToFrame;
uniform vec2 u_size;
void main() {
  vec2 centre = gl_FragCoord.xy * ${REDUCTION}.0;
  vec3 sum = vec3(0.0);
  // Four smooth samples between four pixels each.
  for (int i = 0; i < 4; i++) {
    vec2 offset = vec2(float(i & 1), float(i >> 1)) * 2.0 - 1.0;
    sum += texture(u_frame, project(u_referenceToFrame, centre + offset) / u_size).rgb;
  }
  vec2 p = project(u_referenceToFrame, centre);
  vec2 inside = min(p, u_size - p);
  color = vec4(sum / 4.0, step(3.0, min(inside.x, inside.y)));
}`;

const forEachCopy = (line: (index: number) => string): string =>
  Array.from({ length: MAX_COPIES }, (_, i) => line(i)).join('\n');

/** Mean colour of a small copy at a few spots. */
export const SAMPLE_SPOTS = `uniform sampler2D u_small;
void main() {
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    vec2 offset = (vec2(float(i & 3), float(i >> 2)) - 1.5) / 4.0;
    sum += texture(u_small, (gl_FragCoord.xy + offset) / ${SPOTS}.0);
  }
  color = sum / 16.0;
}`;

/**
 * What most frames agree on: the median of each colour. In alpha it has how
 * much the frames usually differ from it (the median distance), plus 1 where
 * the majority is too narrow to be sure.
 */
export const AGREE = `${forEachCopy((i) => `uniform sampler2D u_small${i};`)}
uniform vec3 u_gains[${MAX_COPIES}];
uniform int u_count;
void sort(inout vec3 values[${MAX_COPIES}], int n) {
  for (int i = 1; i < n; i++) {
    for (int j = i; j > 0; j--) {
      vec3 low = min(values[j - 1], values[j]);
      values[j] = max(values[j - 1], values[j]);
      values[j - 1] = low;
    }
  }
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 values[${MAX_COPIES}];
  int n = 0;
  vec4 s;
  ${forEachCopy((i) => `if (u_count > ${i}) { s = texelFetch(u_small${i}, p, 0); if (s.a > 0.5) { values[n] = s.rgb * u_gains[${i}]; n++; } }`)}
  if (n == 0) {
    color = vec4(0.0);
    return;
  }
  sort(values, n);
  // Of an even number it is the brighter one in the middle. A mean of the two
  // would be half a finger. Fingers and shadows are darker than paper.
  vec3 middle = values[n / 2];
  int others = 0;
  for (int i = 0; i < n; i++) {
    values[i] = abs(values[i] - middle);
    others += max(values[i].r, max(values[i].g, values[i].b)) > ${DISPUTE} ? 1 : 0;
  }
  sort(values, n);
  vec3 spread = values[(n - 1) / 2];
  bool isOpen = n - 2 * others < ${MAJORITY};
  color = vec4(middle, min(max(spread.r, max(spread.g, spread.b)), 0.99) + (isOpen ? 1.0 : 0.0));
}`;

/**
 * How much a frame may differ from the others at each spot, in alpha. Next to
 * edges it is more, because there a tiny shift changes the brightness.
 */
export const TOLERANCE = `uniform sampler2D u_agreed;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 last = textureSize(u_agreed, 0) - 1;
  vec4 centre = texelFetch(u_agreed, p, 0);
  vec3 low = centre.rgb;
  vec3 high = centre.rgb;
  float spread = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec4 s = texelFetch(u_agreed, clamp(p + ivec2(x, y), ivec2(0), last), 0);
      low = min(low, s.rgb);
      high = max(high, s.rgb);
      spread += fract(s.a) / 9.0;
    }
  }
  vec3 range = high - low;
  float edge = max(range.r, max(range.g, range.b));
  color = vec4(centre.rgb, 0.015 + 4.0 * spread + 0.15 * edge);
}`;

/** A small copy of the picture so far. Alpha is 0 where it is empty. */
export const REDUCE_SUM = `uniform sampler2D u_sum;
uniform vec2 u_size;
void main() {
  vec2 centre = gl_FragCoord.xy * ${REDUCTION}.0;
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 offset = vec2(float(i & 1), float(i >> 1)) * 2.0 - 1.0;
    sum += texture(u_sum, (centre + offset) / u_size);
  }
  color = sum.a > 0.0 ? vec4(clamp(sum.rgb / sum.a, 0.0, 1.0), 1.0) : vec4(0.0);
}`;

/** Trust in a small copy, 0 to 1. A spot next to a wrong one is not trusted either, so no outline stays behind. */
export const TRUST = `uniform sampler2D u_small;
uniform sampler2D u_tolerance;
uniform vec3 u_gain;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 last = textureSize(u_small, 0) - 1;
  float trust = 1.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 q = clamp(p + ivec2(x, y), ivec2(0), last);
      vec4 agreed = texelFetch(u_tolerance, q, 0);
      vec4 small = texelFetch(u_small, q, 0);
      vec3 away = abs(small.rgb * u_gain - agreed.rgb);
      float off = max(away.r, max(away.g, away.b)) / agreed.a;
      trust = min(trust, small.a > 0.5 ? 1.0 - smoothstep(1.0, 2.0, off) : 1.0);
    }
  }
  color = vec4(trust);
}`;

/**
 * Drawn with the smaller value winning: 0 clears the sum where the picture so
 * far turned out wrong, a huge value leaves the rest as it is.
 */
export const ERASE = `uniform sampler2D u_kept;
void main() {
  color = vec4(texelFetch(u_kept, ivec2(gl_FragCoord.xy) / ${REDUCTION}, 0).r < 0.5 ? 0.0 : 60000.0);
}`;

/**
 * Reads between pixels along a Catmull-Rom curve, which keeps edges sharper
 * than smooth sampling. The curve needs 4 x 4 pixels; nine smooth samples
 * give the same.
 */
const BICUBIC = `
vec3 sampleAt(vec2 p) {
  vec2 middle = floor(p - 0.5) + 0.5;
  vec2 f = p - middle;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 p0 = (middle - 1.0) / u_size;
  vec2 p12 = (middle + w2 / w12) / u_size;
  vec2 p3 = (middle + 2.0) / u_size;
  return
    (texture(u_frame, vec2(p0.x, p0.y)).rgb * w0.x +
     texture(u_frame, vec2(p12.x, p0.y)).rgb * w12.x +
     texture(u_frame, vec2(p3.x, p0.y)).rgb * w3.x) * w0.y +
    (texture(u_frame, vec2(p0.x, p12.y)).rgb * w0.x +
     texture(u_frame, p12).rgb * w12.x +
     texture(u_frame, vec2(p3.x, p12.y)).rgb * w3.x) * w12.y +
    (texture(u_frame, vec2(p0.x, p3.y)).rgb * w0.x +
     texture(u_frame, vec2(p12.x, p3.y)).rgb * w12.x +
     texture(u_frame, p3).rgb * w3.x) * w3.y;
}`;

/** Adds a frame to the sum, moved to its place, either everywhere or only where the sum was erased. */
export const ACCUMULATE = `uniform sampler2D u_frame;
uniform sampler2D u_trust;
uniform sampler2D u_kept;
uniform mat3 u_referenceToFrame;
uniform vec2 u_size;
uniform vec3 u_gain;
uniform float u_share;
uniform float u_least;
uniform bool u_onlyErased;
${COVERAGE}
${BICUBIC}
void main() {
  if (u_onlyErased && texelFetch(u_kept, ivec2(gl_FragCoord.xy) / ${REDUCTION}, 0).r >= 0.5) {
    color = vec4(0.0);
    return;
  }
  vec2 p = project(u_referenceToFrame, gl_FragCoord.xy);
  vec2 small = gl_FragCoord.xy / ${REDUCTION}.0 / vec2(textureSize(u_trust, 0));
  float weight = max(texture(u_trust, small).r * coverage(p, u_size), u_least) * u_share;
  color = weight > 0.0 ? vec4(max(sampleAt(p) * u_gain, 0.0), 1.0) * weight : vec4(0.0);
}`;

/**
 * Looks at one block of pixels in each of many cells. Red: how much the newest
 * frame differs from the picture so far. Green: strength of the picture's
 * edges, each step multiplied with the same step one pixel along the edge,
 * so noise cancels out. Blue: brightness. Alpha: 1 if the
 * picture had to be erased somewhere in the cell, plus 2 if it is not settled
 * in most of the cell what belongs there.
 */
export const READ_STATE = `uniform sampler2D u_frame;
uniform sampler2D u_sum;
uniform sampler2D u_kept;
uniform sampler2D u_agreed;
uniform mat3 u_referenceToFrame;
uniform vec2 u_size;
uniform vec3 u_gain;
${BICUBIC}
const vec3 LUMA = vec3(0.25, 0.5, 0.25);
float light(ivec2 p) {
  vec4 sum = texelFetch(u_sum, p, 0);
  return dot(sum.rgb, LUMA) / max(sum.a, 1e-6);
}
void main() {
  vec2 cell = vec2(textureSize(u_sum, 0)) / ${CELLS}.0;
  ivec2 origin = ivec2((gl_FragCoord.xy - 0.5) * cell);
  origin = min(origin, textureSize(u_sum, 0) - 11);
  float difference = 0.0;
  for (int i = 0; i < 16; i++) {
    ivec2 q = origin + ivec2(i & 3, i >> 2);
    vec3 value = sampleAt(project(u_referenceToFrame, vec2(q) + 0.5)) * u_gain;
    float off = dot(value, LUMA) - light(q);
    difference += off * off / 16.0;
  }
  float energy = 0.0;
  float brightness = 0.0;
  for (int i = 0; i < 64; i++) {
    ivec2 q = origin + ivec2(i & 7, i >> 3);
    float here = light(q);
    float right = light(q + ivec2(1, 0));
    float below = light(q + ivec2(0, 1));
    energy += (right - here) * (light(q + ivec2(1, 1)) - below)
      + (below - here) * (light(q + ivec2(1, 1)) - right);
    brightness += here / 64.0;
  }
  float erased = 0.0;
  float open = 0.0;
  float count = 0.0;
  ivec2 from = origin / ${REDUCTION};
  ivec2 to = min(ivec2((gl_FragCoord.xy + 0.5) * cell) / ${REDUCTION}, textureSize(u_kept, 0) - 1);
  for (int y = from.y; y <= to.y; y++) {
    for (int x = from.x; x <= to.x; x++) {
      erased = max(erased, texelFetch(u_kept, ivec2(x, y), 0).r < 0.5 ? 1.0 : 0.0);
      open += step(1.0, texelFetch(u_agreed, ivec2(x, y), 0).a);
      count += 1.0;
    }
  }
  // Half floats are coarse near zero.
  color = vec4(difference * ${ENERGY_SCALE}.0, energy * ${ENERGY_SCALE}.0 / 64.0, brightness, erased + (open > 0.5 * count ? 2.0 : 0.0));
}`;

/**
 * Turns a strip of the sum into the mean. Reading between pixels has softened
 * all frames but the reference by a known, small amount, and `u_restore` puts
 * that back.
 */
export const DIVIDE = `uniform sampler2D u_sum;
uniform float u_top;
uniform float u_restore;
vec3 mean(ivec2 p) {
  vec4 sum = texelFetch(u_sum, clamp(p, ivec2(0), textureSize(u_sum, 0) - 1), 0);
  return sum.rgb / sum.a;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) + ivec2(0, int(u_top));
  vec3 centre = mean(p);
  vec3 around = mean(p + ivec2(1, 0)) + mean(p - ivec2(1, 0)) + mean(p + ivec2(0, 1)) + mean(p - ivec2(0, 1));
  color = vec4(clamp(centre + u_restore * (centre - around / 4.0), 0.0, 1.0), 1.0);
}`;
