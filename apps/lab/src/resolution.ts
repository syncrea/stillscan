/** What the person asks the camera for. */
export type Resolution = '4k' | '4x3' | '1080p';

export const RESOLUTION_NAMES: Readonly<Record<Resolution, string>> = {
  '4k': '4K, 16:9 (3840 x 2160)',
  '4x3': 'largest 4:3 picture',
  '1080p': '1080p only (1920 x 1080)',
};

export const toResolution = (value: string): Resolution =>
  value === '4x3' || value === '1080p' ? value : '4k';

const FOUR_BY_THREE = 4 / 3;

/** The iPhone's full 4:3 picture, for browsers that do not reveal the maximum. */
const FALLBACK_LONG_SIDE = 4032;

/**
 * Asks for the largest 4:3 picture inside the camera's maximum. The maximum of
 * the phone in docs/device-lab.md, 4080 x 3072, is itself only roughly 4:3 and
 * is asked for as it is.
 */
export const largestFourByThree = (
  maxWidth = FALLBACK_LONG_SIDE,
  maxHeight = FALLBACK_LONG_SIDE / FOUR_BY_THREE,
): MediaTrackConstraints => {
  const long = Math.max(maxWidth, maxHeight);
  const short = Math.min(maxWidth, maxHeight);
  const isFourByThree = Math.abs(long / short / FOUR_BY_THREE - 1) < 0.02;
  return {
    width: {
      ideal: isFourByThree
        ? long
        : Math.round(Math.min(long, short * FOUR_BY_THREE)),
    },
    height: {
      ideal: isFourByThree
        ? short
        : Math.round(Math.min(short, long / FOUR_BY_THREE)),
    },
  };
};

/** Not in TypeScript's DOM types. Browsers that do not know it ignore it. */
interface NativeSizeConstraints extends MediaTrackConstraints {
  readonly resizeMode?: { readonly exact: 'none' };
}

const LANDSCAPE = { width: { exact: 1920 }, height: { exact: 1080 } };
const PORTRAIT = { width: { exact: 1080 }, height: { exact: 1920 } };
const NATIVE = { resizeMode: { exact: 'none' } } as const;

/**
 * Exactly 1080p, best first. A mode of the camera itself comes before the
 * browser scaling a larger picture down, which looks cleaner than a real
 * 1080p camera. Browsers mostly count the size as the sensor lies, even when
 * the phone is upright, so the upright size only comes second.
 */
export const FULL_HD_ATTEMPTS: readonly NativeSizeConstraints[] = [
  { ...LANDSCAPE, ...NATIVE },
  { ...PORTRAIT, ...NATIVE },
  LANDSCAPE,
  PORTRAIT,
];

export const isFullHd = (width: number, height: number): boolean =>
  Math.max(width, height) === 1920 && Math.min(width, height) === 1080;

/** Says whether the picture comes from the sensor as it is. */
export const describeScaling = (resizeMode: string | undefined): string => {
  switch (resizeMode) {
    case 'none':
      return 'none, a mode of the camera itself';
    case 'crop-and-scale':
      return 'crop-and-scale: cut or made smaller by the browser, so it can look cleaner than a real camera of this size';
    default:
      return 'not reported by this browser';
  }
};
