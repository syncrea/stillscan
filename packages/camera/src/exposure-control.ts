import {
  guessProduct,
  hasFollowed,
  planExposure,
  productOf,
  toLight,
  type Exposure,
  type ExposureLimits,
} from './exposure-rules';

/** How bright a live picture is, 0 to 1, sRGB-encoded. */
export interface LightReading {
  /** When the frame was handed out, by `performance.now()`. */
  readonly at: number;
  /** Mean of the whole picture. */
  readonly picture: number;
  /** Mean inside the page. Left out when no page is in view. */
  readonly page?: number;
  /**
   * `waiting`: a picture would be taken now if the light did not change.
   * `none`: the page in view was taken already, so a change disturbs nobody.
   * @defaultValue `'aiming'`
   */
  readonly demand?: 'none' | 'aiming' | 'waiting';
}

/** What the camera really uses, as far as anybody can know. */
export interface CameraExposure {
  /** In `automatic` mode nobody knows time and ISO: what browsers tell then is out of date. */
  readonly mode: 'automatic' | 'manual';
  /** Milliseconds. */
  readonly exposureTime?: number;
  readonly iso?: number;
  /** Whether the picture was seen to follow the settings. Only in `manual` mode. */
  readonly isConfirmed?: boolean;
}

/** Why the exposure is automatic again. */
export type ExposureFailureReason =
  /** The camera refused the settings. */
  | 'refused'
  /** The camera took the settings, but the picture did not change. */
  | 'no-effect';

/** What happened to the exposure. */
export type ExposureEvent =
  /** The camera was given another exposure. */
  | {
      readonly type: 'changed';
      readonly exposure: CameraExposure;
      /** The light that was measured before, as a share of the wanted light. Left out when nothing was compared. */
      readonly light?: number;
    }
  /** Automatic for good. */
  | {
      readonly type: 'given-up';
      readonly reason: ExposureFailureReason;
      readonly detail?: string;
    };

/** The camera, as far as this needs it. */
export interface ExposurePort {
  /** Read again and again: Chrome on Android learns of them a moment after the start. */
  readonly limits: () => ExposureLimits | undefined;
  /** The exposure time the browser tells in automatic mode, in milliseconds. */
  readonly toldTime: () => number | undefined;
  readonly set: (exposure: Exposure) => Promise<void>;
  readonly setAutomatic: () => Promise<unknown>;
}

export interface ExposureControlOptions {
  /** Milliseconds. */
  readonly maxTime: number;
  readonly port: ExposurePort;
  readonly onEvent: (event: ExposureEvent) => void;
  readonly now?: () => number;
}

/** Keeps the exposure time short and the picture as bright as automatic mode made it. */
export interface ExposureControl {
  /** Begins, or begins anew because the light or the view is another one. */
  readonly restart: () => void;
  /** Goes back to automatic mode and does nothing until `restart`. */
  readonly suspend: () => void;
  /** Takes in the light of a live picture, and corrects the exposure if it has to. */
  readonly measure: (reading: LightReading) => void;
  /**
   * A picture is about to be taken. Nothing changes any more until the next
   * reading. If a good exposure was not found yet, automatic mode takes over.
   */
  readonly settle: () => void;
  readonly exposure: () => CameraExposure;
  /** Frames from this time on show the exposure that is set. */
  readonly validFrom: () => number;
  /** The brightness is changing, or about to. A picture should wait. */
  readonly isChanging: () => boolean;
}

/** Milliseconds until a new exposure shows. The measured phone took 290 to 490, see docs/device-lab.md. */
const TIME_TO_SHOW = 500;
/** Before that, a change counts when it can be seen, but not earlier than this. */
const EARLIEST = 250;
/** The same for the way back to automatic mode, which took 250 to 330. */
const TIME_TO_AUTOMATIC = 400;
/** After this long without any effect, a setting has none. */
const TIME_TO_FOLLOW = 1000;
/** How long a picture waits for the first good exposure. After that it is taken in automatic mode. */
const LONGEST_WAIT = 600;
/** Automatic mode counts as settled after this long, even when the readings differ. */
const PATIENCE = 2000;
/** How much two readings of a settled picture may differ, as a factor. */
const SETTLED = 1.1;
/** How far off the light may be: about half a stop. Less is not worth a visible change. */
const TOLERANCE = 1.4;
/** Without a page, what the phone points at changes the brightness more than the light does. */
const PICTURE_TOLERANCE = 3;
/** Readings in a row that have to be off, so that a hand passing by does not count. */
const READINGS_OFF = 2;
/** One correction multiplies or divides the exposure by this at most. */
const LARGEST_STEP = 6;
/** From here on, a mean is so near to white or black that nobody knows how far off it is. */
const WHITE = 0.93;
const BLACK = 0.03;
/** What to do then. */
const BLIND_STEP = 4;
/** Darker by this factor, to see whether the camera follows at all. */
const PROBE = 0.6;
/** Tries on the way to a brightness, before the camera counts as one that does not follow. */
const MAX_STEPS = 8;
/** A page that was gone for this long may be another one, with another brightness. */
const NEW_PAGE_AFTER = 1000;
/** A page brighter than this cannot be told from one that is burnt out. */
const BRIGHTEST_TARGET = 0.85;
/** How dark a page may be that comes into view later. Automatic mode would brighten a darker one, too. */
const DARKEST_NEW_PAGE = 0.45;

interface Change {
  readonly type: 'changing';
  readonly at: number;
  readonly exposure: Exposure;
  readonly before: LightReading;
  /** How the light should change. Unknown when coming from automatic mode. */
  readonly expected?: number;
  readonly isApplied: boolean;
}

type Phase =
  | { readonly type: 'off' }
  /** Automatic mode, until its brightness is known. */
  | {
      readonly type: 'automatic';
      readonly from: number;
      readonly last?: LightReading;
    }
  | Change
  | { readonly type: 'manual'; readonly exposure: Exposure };

const ratioOf = (value: number, reference: number): number =>
  Math.max(toLight(value), 1e-4) / Math.max(toLight(reference), 1e-4);

const isWithin = (ratio: number, tolerance: number): boolean =>
  ratio <= tolerance && ratio >= 1 / tolerance;

/** How the light differs between two readings, on the page if both have one. */
const compare = (after: LightReading, before: LightReading): number =>
  after.page !== undefined && before.page !== undefined
    ? ratioOf(after.page, before.page)
    : ratioOf(after.picture, before.picture);

const isBlind = ({ page, picture }: LightReading): boolean => {
  const value = page ?? picture;
  return value > WHITE || value < BLACK;
};

export const createExposureControl = ({
  maxTime,
  port,
  onEvent,
  now = () => performance.now(),
}: ExposureControlOptions): ExposureControl => {
  let phase: Phase = { type: 'off' };
  let validFrom = -Infinity;
  let isGivenUp = false;
  /** The picture was seen to follow the settings. */
  let isConfirmed = false;
  /** A good exposure was found since the last start. */
  let isFound = false;
  /** Changes in a row that had no effect. */
  let failures = 0;
  let steps = 0;
  let readingsOff = 0;
  /** The last good product of time and ISO, a better guess than any other. */
  let lastProduct: number | undefined;
  let targets: { readonly picture: number; readonly page?: number } = {
    picture: 0.5,
  };
  let pageSeenAt = -Infinity;
  /** Since when a picture waits for the exposure. */
  let waitingSince: number | undefined;

  const describe = (): CameraExposure =>
    phase.type === 'changing' || phase.type === 'manual'
      ? {
          mode: 'manual',
          exposureTime: phase.exposure.time,
          iso: phase.exposure.iso,
          isConfirmed,
        }
      : { mode: 'automatic' };

  const goAutomatic = (next: Phase): void => {
    const wasManual = describe().mode === 'manual';
    phase = next;
    readingsOff = 0;
    steps = 0;
    isFound = false;
    if (wasManual) {
      validFrom = now() + TIME_TO_AUTOMATIC;
      void port.setAutomatic();
      onEvent({ type: 'changed', exposure: describe() });
    }
  };

  const restart = (): void => {
    if (isGivenUp) {
      return;
    }
    goAutomatic({
      type: 'automatic',
      // While the camera runs, frames under way may still show the light from before.
      from: now() + (phase.type === 'off' ? 0 : TIME_TO_AUTOMATIC),
    });
  };

  const giveUp = (reason: ExposureFailureReason, detail?: string): void => {
    isGivenUp = true;
    goAutomatic({ type: 'off' });
    onEvent({
      type: 'given-up',
      reason,
      ...(detail !== undefined && { detail }),
    });
  };

  const change = (
    exposure: Exposure,
    before: LightReading,
    {
      expected,
      light,
    }: { readonly expected?: number; readonly light?: number },
  ): void => {
    const at = now();
    const next: Change = {
      type: 'changing',
      at,
      exposure,
      before,
      isApplied: false,
      ...(expected !== undefined && { expected }),
    };
    phase = next;
    readingsOff = 0;
    steps++;
    validFrom = at + TIME_TO_SHOW;
    onEvent({
      type: 'changed',
      exposure: describe(),
      ...(light !== undefined && { light }),
    });
    port.set(exposure).then(
      () => {
        if (phase === next) {
          phase = { ...next, isApplied: true };
        }
      },
      (error: unknown) => {
        // Otherwise the camera stopped, or something else is wanted by now.
        if (phase === next) {
          giveUp('refused', String(error));
        }
      },
    );
  };

  /** The light as a share of the wanted light. */
  const shareOf = ({ page, picture }: LightReading): number =>
    page !== undefined && targets.page !== undefined
      ? ratioOf(page, targets.page)
      : ratioOf(picture, targets.picture);

  /** A page that was not there before sets its own target: that it is white says nothing about the light. */
  const adoptPage = ({ at, page }: LightReading): void => {
    if (page === undefined) {
      return;
    }
    if (targets.page === undefined || at - pageSeenAt > NEW_PAGE_AFTER) {
      targets = {
        ...targets,
        page: Math.min(Math.max(page, DARKEST_NEW_PAGE), BRIGHTEST_TARGET),
      };
    }
    pageSeenAt = at;
  };

  /** The exposure that should give the wanted light. Nothing when the camera has no better one. */
  const planCorrection = (
    current: Exposure,
    reading: LightReading,
    limits: ExposureLimits,
  ): Exposure | undefined => {
    const share = shareOf(reading);
    const factor = isBlind(reading)
      ? share > 1
        ? 1 / BLIND_STEP
        : BLIND_STEP
      : Math.min(Math.max(1 / share, 1 / LARGEST_STEP), LARGEST_STEP);
    const product = productOf(current);
    const next = planExposure(product * factor, maxTime, limits, current);
    return isWithin(productOf(next) / product, SETTLED) ? undefined : next;
  };

  const correct = (
    current: Exposure,
    next: Exposure,
    reading: LightReading,
  ): void => {
    lastProduct = productOf(next);
    change(next, reading, {
      expected: productOf(next) / productOf(current),
      light: shareOf(reading),
    });
  };

  const leaveAutomatic = (
    { from, last }: Extract<Phase, { readonly type: 'automatic' }>,
    reading: LightReading,
  ): void => {
    const limits = port.limits();
    if (reading.at < from || !limits) {
      return;
    }
    const isSettled =
      last !== undefined &&
      isWithin(compare(reading, last), SETTLED) &&
      (last.page === undefined) === (reading.page === undefined);
    if (!isSettled && reading.at - from < PATIENCE) {
      phase = { type: 'automatic', from, last: reading };
      return;
    }
    targets = {
      picture: Math.min(reading.picture, BRIGHTEST_TARGET),
      ...(reading.page !== undefined && {
        page: Math.min(reading.page, BRIGHTEST_TARGET),
      }),
    };
    pageSeenAt = reading.at;
    failures = 0;
    change(
      planExposure(
        lastProduct ?? guessProduct(port.toldTime()),
        maxTime,
        limits,
      ),
      reading,
      {},
    );
  };

  const judge = (
    { at, exposure, before, expected, isApplied }: Change,
    reading: LightReading,
  ): void => {
    const limits = port.limits();
    const moved = compare(reading, before);
    const isVisible =
      expected === undefined
        ? !isWithin(moved, TOLERANCE)
        : hasFollowed(moved, expected, 0.6);
    const isShown = reading.at >= at + (isVisible ? EARLIEST : TIME_TO_SHOW);
    if (!isApplied || !isShown || !limits) {
      return;
    }
    validFrom = Math.min(validFrom, reading.at);
    if (expected === undefined) {
      isConfirmed ||= isVisible;
    } else if (hasFollowed(moved, expected, 0.3)) {
      isConfirmed = true;
      failures = 0;
    } else if (!(isBlind(before) && isBlind(reading))) {
      // Two white pictures look the same, whatever the camera does.
      if (reading.at < at + TIME_TO_FOLLOW) {
        return;
      }
      failures++;
      // A camera that has followed before gets a second chance: the light may have changed just now.
      if (!isConfirmed || failures > 1) {
        giveUp('no-effect');
        return;
      }
    }
    if (isFound) {
      adoptPage(reading);
    } else if (reading.page !== undefined) {
      pageSeenAt = reading.at;
    }
    const share = shareOf(reading);
    if (isWithin(share, TOLERANCE)) {
      lastProduct = productOf(exposure) / share;
      isFound = true;
      steps = 0;
      phase = { type: 'manual', exposure };
      return;
    }
    if (steps >= MAX_STEPS) {
      giveUp('no-effect', `still ${share.toFixed(2)} of the wanted light`);
      return;
    }
    const next = planCorrection(exposure, reading, limits);
    if (next) {
      correct(exposure, next, reading);
    } else {
      // The camera cannot do more. Automatic mode would have the same limits.
      isFound = true;
      steps = 0;
      phase = { type: 'manual', exposure };
    }
  };

  /**
   * After a lucky first guess the picture is as bright as before, which is also
   * what a camera shows that ignores all of this. A darker try tells the two
   * apart. It can be seen, so it waits for a moment in which nobody needs the picture.
   */
  const probe = (
    exposure: Exposure,
    reading: LightReading,
    limits: ExposureLimits,
  ): void => {
    const next = planExposure(
      productOf(exposure) * PROBE,
      maxTime,
      limits,
      exposure,
    );
    const expected = productOf(next) / productOf(exposure);
    // At the camera's lowest setting there is nothing darker to try.
    if (!isWithin(expected, SETTLED)) {
      change(next, reading, { expected, light: shareOf(reading) });
    }
  };

  const follow = (exposure: Exposure, reading: LightReading): void => {
    const limits = port.limits();
    adoptPage(reading);
    if (!isConfirmed && limits && reading.demand === 'none') {
      probe(exposure, reading, limits);
      return;
    }
    const share = shareOf(reading);
    const tolerance =
      reading.page === undefined ? PICTURE_TOLERANCE : TOLERANCE;
    const next =
      limits && !isWithin(share, tolerance)
        ? planCorrection(exposure, reading, limits)
        : undefined;
    if (!next) {
      readingsOff = 0;
      return;
    }
    readingsOff++;
    if (readingsOff >= READINGS_OFF) {
      correct(exposure, next, reading);
    }
  };

  /** If a good exposure was not found yet, automatic mode takes over. */
  const settle = (): void => {
    if (phase.type === 'changing' && !isFound) {
      restart();
    }
  };

  /** Finding the first good exposure must not keep anybody waiting for long. */
  const limitWait = ({ at, demand }: LightReading): void => {
    if (demand !== 'waiting' || phase.type !== 'changing') {
      waitingSince = undefined;
      return;
    }
    waitingSince ??= at;
    if (at - waitingSince >= LONGEST_WAIT) {
      settle();
    }
  };

  return {
    restart,
    suspend: () => goAutomatic({ type: 'off' }),
    measure: (reading) => {
      if (phase.type === 'automatic') {
        leaveAutomatic(phase, reading);
      } else if (phase.type === 'changing') {
        judge(phase, reading);
      } else if (phase.type === 'manual') {
        follow(phase.exposure, reading);
      }
      limitWait(reading);
    },
    settle,
    exposure: describe,
    validFrom: () => validFrom,
    isChanging: () => phase.type === 'changing' || readingsOff > 0,
  };
};
