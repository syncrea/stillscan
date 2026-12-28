import { fail, type CodedError, type Failure } from '@stillscan/core';
import type { CameraEnvironment } from './environment';

/** Why a camera could not be opened, apart from its resolution. */
export type OpenFailureCode =
  | 'permission-denied'
  | 'camera-not-found'
  | 'camera-in-use'
  | 'camera-unsupported';

export const describeError = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

const codeOf = (error: unknown): OpenFailureCode => {
  switch (error instanceof Error ? error.name : undefined) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'permission-denied';
    // Overconstrained: the only hard constraint is the device id, so the chosen camera is gone.
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'camera-not-found';
    case 'NotReadableError':
    case 'AbortError':
      // Another app or tab holds the camera, or the hardware did not start.
      return 'camera-in-use';
    default:
      return 'camera-unsupported';
  }
};

/** Turns what `getUserMedia` threw into a code. */
export const toOpenFailure = (
  error: unknown,
): Failure<CodedError<OpenFailureCode>> =>
  fail(codeOf(error), describeError(error));

/** Says why this page cannot use a camera at all, if so. */
export const findMissingSupport = ({
  isSecureContext,
  mediaDevices,
  canReadFrames,
}: CameraEnvironment):
  Failure<CodedError<'camera-unsupported'>> | undefined => {
  if (!isSecureContext) {
    return fail(
      'camera-unsupported',
      'insecure context: open the page over https',
    );
  }
  if (!mediaDevices) {
    return fail('camera-unsupported', 'no navigator.mediaDevices');
  }
  if (!canReadFrames) {
    return fail(
      'camera-unsupported',
      'no VideoFrame or requestVideoFrameCallback',
    );
  }
  return undefined;
};
