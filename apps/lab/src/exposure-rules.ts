/** What the exposure page works out from its numbers. Light is linear: twice the light is twice the number. */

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

/** One look at the picture. */
export interface LightSample {
  /** By `performance.now()`. */
  readonly at: number;
  /** Frames that the browser has shown so far, also those that were not looked at. */
  readonly presented: number;
  readonly light: number;
}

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

const clamp = (value: number, { min, max }: Range): number =>
  Math.min(Math.max(value, min), max);

/** From a stored brightness, 0 to 1, to light. Cameras bend it further, so this is only roughly right. */
export const toLight = (encoded: number): number =>
  encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;

/** The ISO that keeps the light at another exposure time. */
export const exposureFor = (
  time: number,
  { time: knownTime, iso }: Exposure,
  limits: ExposureLimits,
): Exposure & { readonly isLimited: boolean } => {
  const wanted = (knownTime * iso) / time;
  const possible = Math.round(clamp(wanted, limits.iso));
  return {
    time,
    iso: possible,
    isLimited: Math.abs(possible / wanted - 1) > 0.05,
  };
};

/**
 * The next try on the way to a brightness. The ISO changes first; the time
 * only makes up for what the ISO's limits do not allow.
 *
 * @param ratio - Measured light as a share of the wanted light.
 */
export const correctExposure = (
  { time, iso }: Exposure,
  ratio: number,
  limits: ExposureLimits,
): Exposure => {
  // White and black hide how far off the light is, so go in bounded steps.
  const factor = clamp(1 / Math.max(ratio, 1e-6), { min: 1 / 8, max: 8 });
  const nextIso = Math.round(clamp(iso * factor, limits.iso));
  const rest = factor / (nextIso / iso);
  return {
    iso: nextIso,
    time: Math.abs(rest - 1) > 0.1 ? clamp(time * rest, limits.time) : time,
  };
};

const median = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[values.length >> 1] ?? NaN;

/** The light of the latest looks. */
export const latestLight = (samples: readonly LightSample[]): number =>
  median(samples.slice(-4).map(({ light }) => light));

/** Whether the latest looks agree with each other. */
export const isSteady = (samples: readonly LightSample[]): boolean => {
  const latest = samples.slice(-4).map(({ light }) => light);
  const middle = median(latest);
  return (
    latest.length === 4 &&
    latest.every((light) => Math.abs(light - middle) <= middle * 0.05 + 0.002)
  );
};

export interface VisibleChange {
  readonly milliseconds: number;
  readonly frames: number;
}

/**
 * When a change showed: the first look from which on the light stays nearer to
 * its new value than to the old one. Nothing when the light stayed the same.
 *
 * @param start - The last look before the change was asked for.
 */
export const findChange = (
  start: LightSample,
  samples: readonly LightSample[],
): VisibleChange | undefined => {
  const before = start.light;
  const after = latestLight(samples);
  if (!(Math.abs(after - before) > Math.max(before, after) * 0.15)) {
    return undefined;
  }
  const middle = (before + after) / 2;
  const isNew = ({ light }: LightSample): boolean =>
    after > before ? light > middle : light < middle;
  const lastOld = samples.map(isNew).lastIndexOf(false);
  const first = samples[lastOld + 1];
  return (
    first && {
      milliseconds: Math.round(first.at - start.at),
      frames: first.presented - start.presented,
    }
  );
};

/** Whether the light followed a setting: at least half as far as it should, in stops. */
export const hasFollowed = (measured: number, expected: number): boolean =>
  Math.log(measured) / Math.log(expected) > 0.5;

/**
 * Stripes from a flickering lamp: how much the light along the picture differs
 * from one frame to the next, as a share. What the picture shows is the same
 * in both and drops out, as does a change of the whole picture.
 *
 * Stripes of a 100 Hz lamp stand still at exactly 20 or 25 frames per second.
 * Then this does not see them.
 *
 * @param profiles - Light along the picture, one list per frame.
 */
export const stripes = (
  profiles: readonly (readonly number[])[],
): number | undefined => {
  const spreads = profiles.slice(1).map((profile, i) => {
    const ratios = profile.map((light, k) =>
      Math.log(Math.max(light, 1e-3) / Math.max(profiles[i][k], 1e-3)),
    );
    // A person's hand moves the picture, and an edge that passes is no stripe.
    const middle = median(ratios);
    const sorted = ratios
      .map((ratio) => Math.abs(ratio - middle))
      .sort((a, b) => a - b);
    // Half of all values of a sine wave lie within 0.707 of its height. Both frames have stripes.
    return sorted[sorted.length >> 1] / 0.707 / Math.SQRT2;
  });
  return spreads.length > 0 ? median(spreads) : undefined;
};

/** How much the whole picture's light differs from frame to frame: the standard deviation as a share. */
export const flicker = (lights: readonly number[]): number => {
  const mean = lights.reduce((sum, light) => sum + light, 0) / lights.length;
  const squares = lights.reduce((sum, light) => sum + (light - mean) ** 2, 0);
  return Math.sqrt(squares / lights.length) / mean;
};

/** How settings are handed to the camera. */
export type Way = 'together' | 'one by one' | 'growing';

export interface WayResult {
  readonly way: Way;
  readonly followsTime: boolean;
  readonly followsIso: boolean;
}

export type Verdict =
  'works' | 'works in part' | 'has no effect' | 'not offered';

/** The plain answer at the end of the page. */
export const judge = (
  ways: readonly WayResult[],
): { readonly verdict: Verdict; readonly text: string } => {
  const full = ways.find(
    ({ followsTime, followsIso }) => followsTime && followsIso,
  );
  if (full) {
    return {
      verdict: 'works',
      text: `Works. The picture follows the exposure time and the ISO (settings given ${full.way}).`,
    };
  }
  const part = ways.find(
    ({ followsTime, followsIso }) => followsTime || followsIso,
  );
  return part
    ? {
        verdict: 'works in part',
        text: `Works in part. The picture follows the ${part.followsTime ? 'exposure time, but not the ISO' : 'ISO, but not the exposure time'} (settings given ${part.way}).`,
      }
    : {
        verdict: 'has no effect',
        text: 'Has no effect. The browser takes the settings, but the picture does not change.',
      };
};
