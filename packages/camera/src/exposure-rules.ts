/** What an exposure is worth, and which one to ask for. Light is linear: twice the light is twice the number. */

export interface Range {
  readonly min: number;
  readonly max: number;
}

/** What the camera lets a page set. Times are in milliseconds. */
export interface ExposureLimits {
  readonly time: Range;
  readonly iso: Range;
  readonly compensation?: Range;
}

export interface Exposure {
  /** Milliseconds. */
  readonly time: number;
  readonly iso: number;
}

/**
 * The highest ISO to use before the time gets longer. On the measured phone
 * the light grew more slowly from about 1800 on, and one frame had a noise of
 * 0.0041 there against 0.0071 at 3650 (docs/device-lab.md).
 */
const GOOD_ISO = 2000;

/** A page may get this much of the light it should before the time gets longer. Stored, that is about 0.6 instead of 0.7. */
const ENOUGH_LIGHT = 0.8;

/** Below it, cameras only make the numbers smaller, and highlights are lost. */
const LOWEST_ISO = 50;

/**
 * Times to fall back to when the ISO is not enough. A lamp on 50 Hz mains
 * flickers 100 times a second, and multiples of 10 ms cannot show stripes of
 * it. The last one is about what automatic mode used in dim light.
 */
const LONGER_TIMES = [10, 20, 30] as const;

const isRange = (value: unknown): value is Range => {
  const { min, max } = (value ?? {}) as Partial<Range>;
  return typeof min === 'number' && typeof max === 'number' && max > min;
};

/** The limits, or which of the needed settings the camera does not offer. */
export const readLimits = (
  capabilities: Readonly<Record<string, unknown>>,
): ExposureLimits | { readonly missing: readonly string[] } => {
  const { exposureMode, exposureTime, iso, exposureCompensation } =
    capabilities;
  const hasManual =
    Array.isArray(exposureMode) && exposureMode.includes('manual');
  if (hasManual && isRange(exposureTime) && isRange(iso)) {
    return {
      // The specification counts in units of 100 microseconds.
      time: { min: exposureTime.min / 10, max: exposureTime.max / 10 },
      iso: { min: iso.min, max: iso.max },
      ...(isRange(exposureCompensation) && {
        compensation: {
          min: exposureCompensation.min,
          max: exposureCompensation.max,
        },
      }),
    };
  }
  return {
    missing: [
      ...(hasManual ? [] : ['exposureMode "manual"']),
      ...(isRange(exposureTime) ? [] : ['exposureTime']),
      ...(isRange(iso) ? [] : ['iso']),
    ],
  };
};

export const clamp = (value: number, { min, max }: Range): number =>
  Math.min(Math.max(value, min), max);

/** From a stored brightness, 0 to 1, to light. Cameras bend it further, so this is only roughly right. */
export const toLight = (encoded: number): number =>
  encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;

/**
 * Whether the light followed a setting, in stops.
 *
 * @param share - How much of the way it has to go. An ISO may do less than it says.
 */
export const hasFollowed = (
  measured: number,
  expected: number,
  share = 0.5,
): boolean => Math.log(measured) / Math.log(expected) > share;

/** Time multiplied by ISO: how much a camera makes of the light there is. */
export const productOf = ({ time, iso }: Exposure): number => time * iso;

/**
 * The exposure for a wanted product of time and ISO. The time stays at its
 * limit as long as a reasonable ISO makes up for it, or nearly so: a page that
 * is a little darker is better than a blurred one. It gets longer, step by
 * step, where that is not enough, and shorter where the lowest ISO is too much.
 *
 * @param current - What is set. Going back to a shorter time needs some room, so that it does not switch back and forth.
 */
export const planExposure = (
  product: number,
  maxTime: number,
  limits: ExposureLimits,
  current?: Exposure,
): Exposure => {
  const lowest = clamp(LOWEST_ISO, limits.iso);
  const highest = clamp(GOOD_ISO, limits.iso);
  const times = [maxTime, ...LONGER_TIMES.filter((time) => time > maxTime)].map(
    (time) => clamp(time, limits.time),
  );
  const time = times.find(
    (each) =>
      product / each <=
      (highest / ENOUGH_LIGHT) * (current && each < current.time ? 0.8 : 1),
  );
  if (time === undefined) {
    const longest = times[times.length - 1];
    return {
      time: longest,
      iso: Math.round(clamp(product / longest, limits.iso)),
    };
  }
  return product / time < lowest
    ? { time: clamp(product / lowest, limits.time), iso: lowest }
    : { time, iso: Math.round(Math.min(product / time, highest)) };
};

/**
 * A first guess at the product that automatic mode uses. Chrome on Android
 * seems to tell the exposure time of the moment the camera opened, but always
 * ISO 100: it said 1.5 ms in daylight, 8.3 under a lamp and 33 in dim light.
 * A short time means that there is light enough for a low ISO. The picture
 * shows afterwards how far off this was.
 *
 * @param told - The time the browser tells in automatic mode, in milliseconds.
 */
export const guessProduct = (told: number | undefined): number => {
  const time = told !== undefined && told > 0 && told <= 100 ? told : 8;
  return time * (time < 5 ? 100 : 1000);
};
