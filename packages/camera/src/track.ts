import { fail, succeed, type Result } from '@stillscan/core';
import {
  readLimits,
  type Exposure,
  type ExposureLimits,
} from './exposure-rules';
import { describeError } from './failures';

/** From the Image Capture specification; TypeScript's DOM types do not have them. */
interface ImageCaptureSettings {
  readonly focusMode?: string;
  readonly exposureMode?: string;
  readonly exposureTime?: number;
}

interface ImageCaptureCapabilities {
  readonly focusMode?: readonly string[];
  /** A boolean in Chrome; the specification has had both forms. */
  readonly torch?: boolean | readonly boolean[];
  readonly exposureMode?: readonly string[];
  readonly exposureCompensation?: unknown;
}

const capabilitiesOf = (track: MediaStreamTrack): ImageCaptureCapabilities =>
  // Missing in older browsers.
  'getCapabilities' in track
    ? (track.getCapabilities() as ImageCaptureCapabilities)
    : {};

/** Milliseconds a camera gets to take new settings. */
const PATIENCE = 3000;

/** Settings from the Image Capture specification, which TypeScript's DOM types do not have. */
export type ImageCaptureSetting = Readonly<
  Record<string, number | string | boolean>
>;

/**
 * Gives the camera new settings. Rejects when it refuses them, or does not answer.
 *
 * Applied on its own: Chrome refuses to mix these with size constraints, and
 * leaves the size alone when they are the only ones.
 */
export const applyImageCapture = async (
  track: MediaStreamTrack,
  setting: ImageCaptureSetting,
): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      track.applyConstraints({
        advanced: [setting as MediaTrackConstraintSet],
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`no answer for ${PATIENCE} ms`)),
          PATIENCE,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

/** Whether the camera has a light. Ask when it is needed: Chrome on Android learns it only a moment after the start. */
export const supportsTorch = (track: MediaStreamTrack): boolean => {
  const { torch } = capabilitiesOf(track);
  return Array.isArray(torch) ? torch.includes(true) : torch === true;
};

/** Turns the light on or off. Resolves with the new state. */
export const applyTorch = async (
  track: MediaStreamTrack,
  isOn: boolean,
): Promise<Result<boolean, 'camera-unsupported'>> => {
  if (!supportsTorch(track)) {
    return fail('camera-unsupported', 'this camera has no torch');
  }
  try {
    await applyImageCapture(track, { torch: isOn });
    return succeed(isOn);
  } catch (error) {
    return fail('camera-unsupported', describeError(error));
  }
};

/** What the camera allows for time and ISO. Nothing where a page cannot set both. */
export const exposureLimits = (
  track: MediaStreamTrack,
): ExposureLimits | undefined => {
  const limits = readLimits({ ...capabilitiesOf(track) });
  return 'missing' in limits ? undefined : limits;
};

/** The exposure time the browser tells, in milliseconds. Not to be relied on. */
export const toldExposureTime = (
  track: MediaStreamTrack,
): number | undefined => {
  const { exposureTime } = track.getSettings() as ImageCaptureSettings;
  // The specification counts in units of 100 microseconds.
  return exposureTime === undefined ? undefined : exposureTime / 10;
};

/** Sets time and ISO by hand. */
export const applyExposure = (
  track: MediaStreamTrack,
  { time, iso }: Exposure,
): Promise<void> =>
  applyImageCapture(track, {
    exposureMode: 'manual',
    exposureTime: time * 10,
    iso,
  });

/**
 * Gives the camera back its automatic exposure. Each setting on its own when
 * the camera refuses them together. Never throws; says what went wrong.
 */
export const backToAutomatic = async (
  track: MediaStreamTrack,
): Promise<string | undefined> => {
  const { exposureMode, exposureCompensation } = capabilitiesOf(track);
  const mode: ImageCaptureSetting | undefined = exposureMode?.includes(
    'continuous',
  )
    ? { exposureMode: 'continuous' }
    : undefined;
  const compensation: ImageCaptureSetting | undefined = exposureCompensation
    ? { exposureCompensation: 0 }
    : undefined;
  if (!mode && !compensation) {
    return undefined;
  }
  try {
    await applyImageCapture(track, { ...mode, ...compensation });
    return undefined;
  } catch (error) {
    const problems = [String(error)];
    for (const setting of [compensation, mode]) {
      try {
        await (setting && applyImageCapture(track, setting));
      } catch (again) {
        problems.push(String(again));
      }
    }
    return problems.join('; ');
  }
};

/** Asks for continuous focus where the camera offers it and does not already use it. */
export const keepFocusing = async (track: MediaStreamTrack): Promise<void> => {
  const { focusMode } = track.getSettings() as ImageCaptureSettings;
  if (
    focusMode === 'continuous' ||
    !capabilitiesOf(track).focusMode?.includes('continuous')
  ) {
    return;
  }
  try {
    await applyImageCapture(track, { focusMode: 'continuous' });
  } catch {
    // The camera keeps the focus mode it has. A scan still works, so there is nothing to report.
  }
};
