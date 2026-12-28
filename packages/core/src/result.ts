import type { Size } from './geometry';

/**
 * Every expected failure of the SDK. Exceptions are only for programming
 * mistakes. The SDK never returns texts for people: an app or the UI package
 * turns codes into words.
 */
export type ErrorCode =
  // Camera
  | 'permission-denied'
  | 'camera-not-found'
  | 'camera-in-use'
  | 'camera-unsupported'
  | 'camera-ended'
  | 'resolution-too-low'
  // Detection
  | 'model-load-failed'
  | 'model-invalid'
  | 'detection-failed'
  // Capture and page image
  | 'capture-failed'
  | 'invalid-corners'
  | 'image-unreadable'
  | 'image-too-large'
  | 'export-failed'
  // Session
  | 'not-running'
  | 'unknown-page'
  // Everywhere
  | 'aborted'
  | 'worker-failed'
  | 'graphics-unavailable'
  | 'graphics-lost'
  | 'out-of-memory';

/** An expected failure. */
export interface CodedError<TCode extends string> {
  /** What failed. */
  readonly code: TCode;
  /** Technical detail for a developer's log. Never show it to people. */
  readonly detail?: string;
}

/** The camera granted fewer pixels than the app accepts. */
export interface ResolutionTooLowError extends CodedError<'resolution-too-low'> {
  /** The size the camera offered. */
  readonly granted: Size;
}

/**
 * The error type that belongs to a code. Distributes over unions, so
 * `ScannerError<'aborted' | 'resolution-too-low'>` can be narrowed by `code`.
 */
export type ScannerError<TCode extends ErrorCode = ErrorCode> =
  TCode extends 'resolution-too-low'
    ? ResolutionTooLowError
    : CodedError<TCode>;

/** It worked. */
export interface Success<TValue> {
  readonly success: true;
  /** What was asked for. */
  readonly value: TValue;
}

/** It failed in an expected way. */
export interface Failure<TError> {
  readonly success: false;
  /** What went wrong. */
  readonly error: TError;
}

/** The outcome of anything that can fail in an expected way. Check `success`, then TypeScript knows whether there is a `value` or an `error`. */
export type Result<TValue, TCode extends ErrorCode = ErrorCode> =
  Success<TValue> | Failure<ScannerError<TCode>>;

/** Wraps a value as a success. */
export const succeed = <TValue>(value: TValue): Success<TValue> => ({
  success: true,
  value,
});

/** Builds a failure from a code. `resolution-too-low` needs its own literal, because it carries the granted size. */
export const fail = <TCode extends Exclude<ErrorCode, 'resolution-too-low'>>(
  code: TCode,
  detail?: string,
): Failure<CodedError<TCode>> => ({
  success: false,
  error: detail === undefined ? { code } : { code, detail },
});
