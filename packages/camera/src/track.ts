import { fail, succeed, type Result } from '@stillscan/core';
import { describeError } from './failures';

/** From the Image Capture specification; TypeScript's DOM types do not have them. */
interface ImageCaptureSettings {
  readonly focusMode?: string;
  readonly iso?: number;
  readonly exposureTime?: number;
}

/** How the camera takes its pictures right now, as far as the browser tells. */
export interface Exposure {
  /** Sensitivity of the sensor. */
  readonly iso?: number;
  /** How long each picture is exposed, in milliseconds. */
  readonly exposureTime?: number;
}
interface ImageCaptureCapabilities {
  readonly focusMode?: readonly string[];
  /** A boolean in Chrome; the specification has had both forms. */
  readonly torch?: boolean | readonly boolean[];
}

const capabilitiesOf = (track: MediaStreamTrack): ImageCaptureCapabilities =>
  // Missing in older browsers.
  'getCapabilities' in track
    ? (track.getCapabilities() as ImageCaptureCapabilities)
    : {};

/**
 * Applied on its own: Chrome refuses to mix these with size constraints, and
 * leaves the size alone when they are the only ones.
 */
const applyImageCapture = (
  track: MediaStreamTrack,
  setting: { readonly torch: boolean } | { readonly focusMode: string },
): Promise<void> =>
  track.applyConstraints({ advanced: [setting as MediaTrackConstraintSet] });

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

/** Reads the exposure. Chrome on Android has it, most others tell nothing. */
export const readExposure = (track: MediaStreamTrack): Exposure => {
  const { iso, exposureTime } = track.getSettings() as ImageCaptureSettings;
  return {
    ...(iso !== undefined && { iso }),
    // The specification counts in units of 100 microseconds.
    ...(exposureTime !== undefined && { exposureTime: exposureTime / 10 }),
  };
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
