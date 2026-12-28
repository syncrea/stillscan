let offset = 0;

/**
 * Milliseconds on a clock that the page and its workers share.
 * `performance.now()` starts anew in each of them, and `timeOrigin` does not
 * make up for it: on the first phone the two were 74 seconds apart, because
 * the page's clock had stood still while the phone slept. So the page tells
 * each worker its time when it starts.
 */
export const clock = (): number => performance.now() + offset;

/** Sets this thread's clock to the page's time. */
export const setClock = (now: number): void => {
  offset = now - performance.now();
};
