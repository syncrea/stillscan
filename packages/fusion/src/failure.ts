import { fail, type CodedError, type Failure } from '@stillscan/core';

/**
 * Turns what the browser throws while reading pictures into a code: memory
 * ran out, or the picture's data is gone. Anything else is a bug and is
 * thrown on.
 */
export const readFailure = (
  error: unknown,
): Failure<CodedError<'out-of-memory' | 'capture-failed'>> => {
  if (error instanceof RangeError) {
    return fail('out-of-memory', error.message);
  }
  if (error instanceof DOMException) {
    return fail('capture-failed', `${error.name}: ${error.message}`);
  }
  throw error;
};
