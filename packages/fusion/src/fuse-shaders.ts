/** Side of the squares in which frames are compared with each other, in pixels. */
export const REDUCTION = 4;

/** Spots per side at which the brightness of the frames is compared. */
export const SPOTS = 32;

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

const forEachFrame = (count: number, line: (index: number) => string): string =>
  Array.from({ length: count }, (_, i) => line(i)).join('\n');

const smallFrames = (count: number): string =>
  forEachFrame(count, (i) => `uniform sampler2D u_small${i};`);

/** Mean colour of all small copies at a few spots: one strip per frame, below each other. */
export const sampleSpots = (count: number): string => `${smallFrames(count)}
vec4 average(sampler2D small, vec2 spot) {
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    vec2 offset = (vec2(float(i & 3), float(i >> 2)) + 0.5) / 4.0;
    sum += texture(small, (spot + offset) / ${SPOTS}.0);
  }
  return sum / 16.0;
}
void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  int frame = cell.y / ${SPOTS};
  vec2 spot = vec2(cell.x, cell.y % ${SPOTS});
  color = vec4(0.0);
  ${forEachFrame(count, (i) => `if (frame == ${i}) color = average(u_small${i}, spot);`)}
}`;

/**
 * What most frames agree on: the median of each colour, and in alpha how much
 * the frames usually differ from it (the median distance in brightness).
 */
export const agree = (count: number): string => `${smallFrames(count)}
uniform vec3 u_gains[${count}];
const int COUNT = ${count};
void sort(inout vec3 values[COUNT], int n) {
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
  vec3 values[COUNT];
  int n = 0;
  vec4 s;
  ${forEachFrame(count, (i) => `s = texelFetch(u_small${i}, p, 0); if (s.a > 0.5) { values[n] = s.rgb * u_gains[${i}]; n++; }`)}
  if (n == 0) {
    color = vec4(0.0);
    return;
  }
  sort(values, n);
  vec3 middle = 0.5 * (values[(n - 1) / 2] + values[n / 2]);
  for (int i = 0; i < n; i++) {
    values[i] = abs(values[i] - middle);
  }
  sort(values, n);
  vec3 spread = values[(n - 1) / 2];
  color = vec4(middle, max(spread.r, max(spread.g, spread.b)));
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
      spread += s.a / 9.0;
    }
  }
  vec3 range = high - low;
  float edge = max(range.r, max(range.g, range.b));
  color = vec4(centre.rgb, 0.015 + 4.0 * spread + 0.15 * edge);
}`;

/** Trust in a frame, 0 to 1. A spot next to a wrong one is not trusted either, so no outline stays behind. */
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

/** Adds a frame to the sum, moved to its place. */
export const ACCUMULATE = `uniform sampler2D u_frame;
uniform sampler2D u_trust;
uniform mat3 u_referenceToFrame;
uniform vec2 u_size;
uniform vec3 u_gain;
uniform float u_share;
uniform float u_least;
${COVERAGE}
${BICUBIC}
void main() {
  vec2 p = project(u_referenceToFrame, gl_FragCoord.xy);
  float weight = max(texture(u_trust, gl_FragCoord.xy / ${REDUCTION}.0 / vec2(textureSize(u_trust, 0))).r * coverage(p, u_size), u_least) * u_share;
  color = weight > 0.0 ? vec4(sampleAt(p) * u_gain, 1.0) * weight : vec4(0.0);
}`;

/** Turns the sum into the mean. */
export const DIVIDE = `uniform sampler2D u_sum;
void main() {
  vec4 sum = texelFetch(u_sum, ivec2(gl_FragCoord.xy), 0);
  color = vec4(clamp(sum.rgb / sum.a, 0.0, 1.0), 1.0);
}`;
