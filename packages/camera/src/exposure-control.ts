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

/** Keeps the exposure time short and the page about as bright as automatic mode would, never much brighter. */
export interface ExposureControl {
  /** Begins, or begins anew because the light or the view is another one. */
  readonly restart: () => void;
  /** Goes back to automatic mode and does nothing until `restart`. */
  readonly suspend: () => void;
  /** Takes in the light of a live picture, and corrects the exposure if it has to. */
  readonly measure: (reading: LightReading) => void;
  /**
   * A picture is about to be taken. Nothing changes any more until the next
   * reading. If a good exposure was not found yet, or the page is burnt out,
   * automatic mode takes over.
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
/** The same for a later correction, which starts closer and mostly needs one step. */
const LONGEST_CORRECTION = 1000;
/** Automatic mode counts as settled after this long, even when the readings differ. */
const PATIENCE = 2000;
/** How much two readings of a settled picture may differ, as a factor. */
const SETTLED = 1.1;
/**
 * How bright a page may get. Automatic mode gave paper 0.65 to 0.81, mostly
 * about 0.7. From about 0.83 on the measured phone squeezes the highlights,
 * and thin print is lost for good, so there is little room above.
 */
const BRIGHTEST_PAGE = 0.78;
/** Where a page that is too bright is brought to, and the most a page is brightened to. */
const PAPER = 0.7;
/** A page that comes into view may be coloured or dark. Below this it needs more light all the same, */
const DARKEST_NEW_PAGE = 0.45;
/** but only this much, so that white parts of it do not burn out. */
const BRIGHTENED_PAGE = 0.6;
/** From here on a page is not too dark for a picture. What is missing is made up for when nobody waits. */
const BRIGHT_ENOUGH = 0.55;
/** How much darker a page may get while it is in view: half a stop. A dark page can be saved, a burnt out one cannot. */
const DARKER = 1.4;
/** A page looks different after the first change by at least this factor if the camera follows. */
const VISIBLE = 1.4;
/** Without a page, only a picture in which none could be found says anything about the exposure ... */
const PICTURE_BLACK = 0.1;
const PICTURE_WHITE = 0.95;
/** ... and only when it stays like that. A phone that is lowered between two pages is back before. */
const LOST_AFTER = 3000;
/** Readings in a row that have to be off, so that a hand passing by does not count. */
const READINGS_OFF = 2;
/** One correction multiplies or divides the exposure by this at most. */
const LARGEST_STEP = 10;
/** From here on, a mean is so near to white or black that nobody knows how far off it is. */
const WHITE = 0.93;
const BLACK = 0.03;
/** What to do then. A second step in a row is larger: the first guess was far off. */
const STEPS_DOWN = [1 / 3.5, 1 / 8] as const;
const STEP_UP = 4;
/** Darker by this factor, to see whether the camera follows at all. */
const PROBE = 0.6;
/** Tries on the way to a brightness, before the camera counts as one that does not follow. */
const MAX_STEPS = 8;
/** A page that was gone for this long may be another one, with another brightness. */
const NEW_PAGE_AFTER = 500;
/** A first exposure without a page to measure it by is given up after this long. */
const PAGE_LOST_AFTER = 1000;

interface Change {
  readonly type: 'changing';
  readonly at: number;
  readonly exposure: Exposure;
  readonly before: LightReading;
  /** How the light should change. Unknown when coming from automatic mode. */
  readonly expected?: number;
  readonly isApplied: boolean;
  /** Only a try. This is set again afterwards, whatever is in view by then. */
  readonly backTo?: Exposure;
}

type Phase =
  | { readonly type: 'off' }
  /** Automatic mode, until a page is in view and its brightness is known. */
  | {
      readonly type: 'automatic';
      readonly from: number;
      /** The first reading of the page in view, and the last one. */
      readonly first?: LightReading;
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

const valueOf = ({ page, picture }: LightReading): number => page ?? picture;

const isBurnt = (reading: LightReading): boolean => valueOf(reading) > WHITE;

const isBlind = (reading: LightReading): boolean =>
  isBurnt(reading) || valueOf(reading) < BLACK;

const isTooBright = ({ page }: LightReading): boolean =>
  page !== undefined && page > BRIGHTEST_PAGE;

/** Whether two readings show the same thing, a page or none. */
const areAlike = (one: LightReading, other: LightReading): boolean =>
  (one.page === undefined) === (other.page === undefined);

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
  /** The last of them was too bright. */
  let isOffBright = false;
  /** The last product of time and ISO that was good for a page, a better guess than any other. */
  let lastProduct: number | undefined;
  /** How bright the page in view should be. Without one, nobody has looked at it in a valid exposure yet. */
  let target: number | undefined;
  let pageSeenAt = -Infinity;
  let isPageMissing = false;
  /** Since when a picture without a page is so dark or bright that none could be found. */
  let lostSince: number | undefined;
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
    lostSince = undefined;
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
      light,
      ...rest
    }: Pick<Change, 'expected' | 'backTo'> & { readonly light?: number },
  ): void => {
    const at = now();
    const next: Change = {
      type: 'changing',
      at,
      exposure,
      before,
      isApplied: false,
      ...rest,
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

  /**
   * Decides how bright the page in view should be. A page that is new keeps
   * the brightness it has if that is a sensible one: a coloured page is not
   * made white. It never takes over a brightness that automatic mode would not give.
   */
  const adoptPage = ({ page }: LightReading): void => {
    if (page !== undefined) {
      // While the first good exposure is looked for, a dark page may as well be a wrong exposure.
      const isTooDark = page < (isFound ? DARKEST_NEW_PAGE : BRIGHTENED_PAGE);
      target ??= isTooDark ? BRIGHTENED_PAGE : Math.min(page, PAPER);
    }
  };

  /** Notices when the page in view may be another one. No readings at all, as while a page is made, do not count as absence. */
  const trackPage = ({ at, page }: LightReading): void => {
    if (page === undefined) {
      isPageMissing = true;
      return;
    }
    if (isPageMissing && at - pageSeenAt > NEW_PAGE_AFTER) {
      target = undefined;
    }
    isPageMissing = false;
    pageSeenAt = at;
  };

  /** The light on the page as a share of the wanted light. */
  const shareOf = (page: number): number => ratioOf(page, target ?? PAPER);

  const isGood = (reading: LightReading, page: number): boolean =>
    !isTooBright(reading) &&
    (shareOf(page) >= 1 / DARKER ||
      (page >= BRIGHT_ENOUGH && reading.demand !== 'none'));

  /** The exposure that should give the wanted light. Nothing when the camera has no better one. */
  const planCorrection = (
    current: Exposure,
    reading: LightReading,
    page: number,
    limits: ExposureLimits,
  ): Exposure | undefined => {
    const factor = isBurnt(reading)
      ? STEPS_DOWN[Math.min(steps, STEPS_DOWN.length - 1)]
      : isBlind(reading)
        ? STEP_UP
        : Math.min(Math.max(1 / shareOf(page), 1 / LARGEST_STEP), LARGEST_STEP);
    const product = productOf(current);
    const next = planExposure(product * factor, maxTime, limits, current);
    const step = productOf(next) / product;
    // Too little ISO for the short time is no reason to go the other way.
    return isWithin(step, SETTLED) || step > 1 !== factor > 1
      ? undefined
      : next;
  };

  const correct = (
    current: Exposure,
    next: Exposure,
    reading: LightReading,
    page: number,
  ): void =>
    change(next, reading, {
      expected: productOf(next) / productOf(current),
      light: shareOf(page),
    });

  /** The exposure is good for the page, or as good as it gets. */
  const keep = (exposure: Exposure): void => {
    isFound = true;
    steps = 0;
    phase = { type: 'manual', exposure };
  };

  const leaveAutomatic = (
    { from, first, last }: Extract<Phase, { readonly type: 'automatic' }>,
    reading: LightReading,
  ): void => {
    const limits = port.limits();
    if (reading.at < from || !limits) {
      return;
    }
    // What a desk or the floor looks like says nothing about a page.
    if (reading.page === undefined) {
      phase = { type: 'automatic', from };
      return;
    }
    const isSettled =
      last !== undefined && isWithin(compare(reading, last), SETTLED);
    if (!isSettled && reading.at - (first ?? reading).at < PATIENCE) {
      phase = {
        type: 'automatic',
        from,
        first: first ?? reading,
        last: reading,
      };
      return;
    }
    // Automatic mode knows best, also for a dark page.
    target = Math.min(reading.page, PAPER);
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
    { at, exposure, before, expected, isApplied, backTo }: Change,
    reading: LightReading,
  ): void => {
    const limits = port.limits();
    const { page } = reading;
    const moved = compare(reading, before);
    const isComparable = areAlike(reading, before);
    const isVisible =
      isComparable &&
      (expected === undefined
        ? !isWithin(moved, VISIBLE)
        : hasFollowed(moved, expected, 0.6));
    const isShown = reading.at >= at + (isVisible ? EARLIEST : TIME_TO_SHOW);
    if (!isApplied || !isShown || !limits) {
      return;
    }
    validFrom = Math.min(validFrom, reading.at);
    if (expected === undefined) {
      isConfirmed ||= isVisible;
    } else if (!isComparable) {
      // The page came or went meanwhile, so nobody can tell whether the camera followed.
    } else if (hasFollowed(moved, expected, isBurnt(before) ? 0.1 : 0.3)) {
      // Highlights are squeezed: much less light looks only a little darker.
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
    if (backTo) {
      change(backTo, reading, {
        expected: productOf(backTo) / productOf(exposure),
      });
      return;
    }
    if (page === undefined) {
      if (isFound) {
        // It was planned by a page, so the next one can be measured in it.
        steps = 0;
        phase = { type: 'manual', exposure };
      } else if (reading.at - pageSeenAt > PAGE_LOST_AFTER) {
        restart();
      }
      return;
    }
    adoptPage(reading);
    if (!isFound && !isBlind(reading)) {
      lastProduct = productOf(exposure) / shareOf(page);
    }
    if (isGood(reading, page)) {
      keep(exposure);
      return;
    }
    if (isFound && isBurnt(before) && isBurnt(reading)) {
      // The light has changed a lot. Automatic mode is there sooner than the next steps.
      lastProduct = productOf(exposure) * STEPS_DOWN[0];
      restart();
      return;
    }
    if (steps >= MAX_STEPS) {
      giveUp(
        'no-effect',
        `still ${shareOf(page).toFixed(2)} of the wanted light`,
      );
      return;
    }
    const next = planCorrection(exposure, reading, page, limits);
    if (next) {
      correct(exposure, next, reading, page);
    } else {
      // The camera cannot do more. Automatic mode would have the same limits.
      keep(exposure);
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
      change(next, reading, { expected, backTo: exposure });
    }
  };

  /** Hands over to automatic mode when the exposure is so wrong that no page could be found. */
  const watchForLoss = ({ at, picture }: LightReading): void => {
    if (picture >= PICTURE_BLACK && picture <= PICTURE_WHITE) {
      lostSince = undefined;
      return;
    }
    lostSince ??= at;
    if (at - lostSince >= LOST_AFTER) {
      restart();
    }
  };

  const follow = (exposure: Exposure, reading: LightReading): void => {
    const { page } = reading;
    if (page === undefined) {
      // The exposure stays: a phone that is lowered sees dark things, not less light.
      readingsOff = 0;
      watchForLoss(reading);
      return;
    }
    lostSince = undefined;
    const limits = port.limits();
    adoptPage(reading);
    if (!isConfirmed && limits && reading.demand === 'none') {
      probe(exposure, reading, limits);
      return;
    }
    const next =
      limits && !isGood(reading, page)
        ? planCorrection(exposure, reading, page, limits)
        : undefined;
    if (!next) {
      readingsOff = 0;
      return;
    }
    readingsOff++;
    isOffBright = isTooBright(reading);
    if (readingsOff >= READINGS_OFF) {
      correct(exposure, next, reading, page);
    }
  };

  const isChanging = (): boolean =>
    phase.type === 'changing' || readingsOff > 0;

  /** Automatic mode takes over where the picture would show a wrong exposure. */
  const settle = (): void => {
    const isUncertain =
      phase.type === 'changing'
        ? !isFound || isBurnt(phase.before)
        : readingsOff > 0 && isOffBright;
    if (isUncertain) {
      restart();
    }
  };

  /** Finding a good exposure must not keep anybody waiting for long. */
  const limitWait = ({ at, demand }: LightReading): void => {
    if (demand !== 'waiting' || !isChanging()) {
      waitingSince = undefined;
      return;
    }
    waitingSince ??= at;
    if (at - waitingSince >= (isFound ? LONGEST_CORRECTION : LONGEST_WAIT)) {
      restart();
    }
  };

  return {
    restart,
    suspend: () => goAutomatic({ type: 'off' }),
    measure: (reading) => {
      trackPage(reading);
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
    isChanging,
  };
};
