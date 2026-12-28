/** Milliseconds on a clock that the page and its workers share. `performance.now()` alone starts anew in each of them. */
export const clock = (): number => performance.timeOrigin + performance.now();
