/** A hint has to stay this long before it is spoken. */
export const SETTLE_TIME = 900;
/** Time to listen and react before the next hint is spoken. */
export const MIN_PAUSE = 3000;

/** Speaks what matters and leaves out what passes by. */
export interface HintAnnouncer {
  /** Tells what is on show now. The same text again changes nothing. */
  readonly update: (text: string | undefined) => void;
  readonly stop: () => void;
}

/**
 * Hints change several times a second while somebody moves the phone. Read
 * out one by one they would drown everything else, so a hint is only spoken
 * when it lasts, and not right after another one.
 */
export const createHintAnnouncer = (
  announce: (text: string) => void,
): HintAnnouncer => {
  let current: string | undefined;
  let spoken: string | undefined;
  let spokenAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    update: (text) => {
      if (text === current) {
        return;
      }
      current = text;
      clearTimeout(timer);
      if (text === undefined || text === spoken) {
        return;
      }
      const wait = Math.max(
        SETTLE_TIME,
        spokenAt + MIN_PAUSE - performance.now(),
      );
      timer = setTimeout(() => {
        spoken = text;
        spokenAt = performance.now();
        announce(text);
      }, wait);
    },
    stop: () => {
      clearTimeout(timer);
      current = undefined;
      spoken = undefined;
    },
  };
};
