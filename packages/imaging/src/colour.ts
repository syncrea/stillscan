/** Red, green and blue in linear light, 1 is white. */
export type LinearColour = readonly [number, number, number];

/** sRGB-encoded value to linear light, both 0 to 1. */
export const toLinear = (value: number): number =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

/** Linear light to an sRGB-encoded value, both 0 to 1. */
export const toEncoded = (value: number): number =>
  value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;

/** Brightness as the eye weighs it (Rec. 709), in linear light. */
export const luminance = ([r, g, b]: LinearColour): number =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

/** The same functions for shaders. */
export const COLOUR_GLSL = `
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 toLinear(vec3 c) {
  c = max(c, 0.0);
  return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92,
    lessThanEqual(c, vec3(0.04045)));
}
vec3 toEncoded(vec3 c) {
  c = max(c, 0.0);
  return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92,
    lessThanEqual(c, vec3(0.0031308)));
}`;
