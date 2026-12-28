import type { Quad } from '@stillscan/core';
import { cornerMovement } from './page-shape';
import type { AutoCaptureSettings } from './settings';
import { signatureDistance, type PageSignature } from './signature';

/** A page as it was seen at one moment. */
export interface Sighting {
  readonly time: number;
  readonly quad: Quad;
  readonly signature?: PageSignature;
}

/** Whether two sightings surely show different things. Without both signatures nobody can tell. */
export const looksDifferent = (
  a: Pick<Sighting, 'signature'>,
  b: Pick<Sighting, 'signature'>,
  { signatureChange }: Pick<AutoCaptureSettings, 'signatureChange'>,
): boolean =>
  a.signature !== undefined &&
  b.signature !== undefined &&
  signatureDistance(a.signature, b.signature) >= signatureChange;

/**
 * Adds a sighting and keeps the run that leads up to it without a break: all
 * sightings that match the newest one, back to where the steady time began.
 * Comparing with the newest one, not the first, lets the run start by itself
 * as soon as the hand comes to rest.
 */
export const extendSteadyRun = (
  run: readonly Sighting[],
  latest: Sighting,
  settings: AutoCaptureSettings,
): readonly Sighting[] => {
  const extended = [...run, latest];
  let start = extended.length - 1;
  while (start > 0) {
    const earlier = extended[start - 1];
    const isLongEnough =
      latest.time - extended[start].time >= settings.steadyTime &&
      extended.length - start >= settings.minDetections;
    if (
      isLongEnough ||
      extended[start].time - earlier.time > settings.maxGap ||
      cornerMovement(earlier.quad, latest.quad) > settings.tolerance ||
      looksDifferent(earlier, latest, settings)
    ) {
      break;
    }
    start--;
  }
  return extended.slice(start);
};

/** How much of the steady time is done, 0 to 1. */
export const steadyProgress = (
  run: readonly Sighting[],
  {
    steadyTime,
    minDetections,
  }: Pick<AutoCaptureSettings, 'steadyTime' | 'minDetections'>,
): number => {
  if (run.length < 2) {
    return 0;
  }
  const span = run[run.length - 1].time - run[0].time;
  return Math.min(1, span / steadyTime, run.length / minDetections);
};
