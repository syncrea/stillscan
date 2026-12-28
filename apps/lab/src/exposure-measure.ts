/** Finds out whether a page can set the camera's exposure, on a camera that is running. Numbers only. */
import {
  createFrame,
  createPlaneReader,
  quadFromSize,
  mapQuad,
  type CameraPlanes,
  type Frame,
} from '@stillscan/core';
import { createScoreStage } from '@stillscan/fusion';
import {
  correctExposure,
  exposureFor,
  findChange,
  flicker,
  hasFollowed,
  isSteady,
  judge,
  latestLight,
  readLimits,
  stripes,
  toLight,
  type Exposure,
  type LightSample,
  type Verdict,
  type VisibleChange,
  type Way,
  type WayResult,
} from './exposure-rules';
import type { Outcome, ReportEntry } from './report';

/** From then on no new step starts. Going back to automatic always happens. */
const TIME_LIMIT = 48_000;
/** Milliseconds a change gets to show, at least and at most. */
const SETTLE = { least: 700, most: 1500 };
/** The same where the question is whether it shows at all. */
const SETTLE_TEST = { least: 1000, most: 1800 };
/** Milliseconds of looking at one exposure, held still and moving. */
const LOOK_STILL = 1300;
const LOOK_MOVING = 2500;
/** Milliseconds a person gets to start moving. */
const TIME_TO_MOVE = 1500;
const STILL_TIMES = [33, 20, 10, 8.3, 5, 2.5];
const MOVING_TIMES = [33, 10];
/** Where the search for a good ISO begins. */
const FIRST_TIME = 10;
/** Chrome on Android learns what a camera can do only a moment after the start. */
const TIME_FOR_CAPABILITIES = 2000;
/** Parts along the picture whose light is compared. */
const PARTS = 60;
/** Pixels across the strips that are read for that. */
const STRIP = 64;

type Settings = Readonly<Record<string, number | string>>;

export interface ExposureReport {
  readonly entries: readonly ReportEntry[];
  readonly verdict: Verdict | 'stopped';
  readonly text: string;
}

export interface MeasureOptions {
  readonly track: MediaStreamTrack;
  readonly video: HTMLVideoElement;
  /** What the person should do, or what is going on. */
  readonly onStep: (text: string) => void;
  readonly onEntries: (entries: readonly ReportEntry[]) => void;
  /** Ends the measurement. The camera still goes back to automatic. */
  readonly signal: AbortSignal;
}

const settingsOf = (track: MediaStreamTrack): Settings =>
  track.getSettings() as unknown as Settings;

const capabilitiesOf = (
  track: MediaStreamTrack,
): Readonly<Record<string, unknown>> =>
  // Missing in older browsers.
  'getCapabilities' in track
    ? (track.getCapabilities() as Readonly<Record<string, unknown>>)
    : {};

const withTimeout = async <T>(work: Promise<T>, what: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${what} took longer than 3 s`)),
          3000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

const apply = (track: MediaStreamTrack, settings: Settings): Promise<void> =>
  withTimeout(
    track.applyConstraints({
      advanced: [settings as unknown as MediaTrackConstraintSet],
    }),
    'applyConstraints',
  );

/** Hands the settings over in one of the ways. Phones differ in which of them they follow. */
const applyExposure = async (
  track: MediaStreamTrack,
  { time, iso }: Exposure,
  way: Way,
): Promise<void> => {
  const mode = { exposureMode: 'manual' };
  // The specification counts in units of 100 microseconds.
  const exposureTime = { exposureTime: time * 10 };
  const steps: Readonly<Record<Way, readonly Settings[]>> = {
    together: [{ ...mode, ...exposureTime, iso }],
    'one by one': [mode, exposureTime, { iso }],
    growing: [
      mode,
      { ...mode, ...exposureTime },
      { ...mode, ...exposureTime, iso },
    ],
  };
  for (const step of steps[way]) {
    await apply(track, step);
  }
};

/**
 * Gives the camera back its automatic exposure. Each setting on its own when
 * the camera refuses them together. Never throws; says what went wrong.
 */
export const backToAutomatic = async (
  track: MediaStreamTrack,
): Promise<string | undefined> => {
  const { exposureMode, exposureCompensation } = capabilitiesOf(track);
  const mode: Settings | undefined =
    Array.isArray(exposureMode) && exposureMode.includes('continuous')
      ? { exposureMode: 'continuous' }
      : undefined;
  const compensation: Settings | undefined = exposureCompensation
    ? { exposureCompensation: 0 }
    : undefined;
  if (!mode && !compensation) {
    return undefined;
  }
  try {
    await apply(track, { ...mode, ...compensation });
    return undefined;
  } catch (error) {
    const problems = [String(error)];
    for (const setting of [compensation, mode]) {
      try {
        await (setting && apply(track, setting));
      } catch (again) {
        problems.push(String(again));
      }
    }
    return problems.join('; ');
  }
};

interface Look extends LightSample {
  /** Seconds, by the camera's clock. */
  readonly mediaTime: number;
  /** Mean brightness as stored, 0 to 1. */
  readonly brightness: number;
  /** Light along the picture's height and along its width. */
  readonly down: readonly number[];
  readonly across: readonly number[];
  readonly noise?: number;
  readonly sharpness?: number;
}

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

const median = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[values.length >> 1];

/** Mean brightness, 0 to 1, of equal parts along a strip of the camera's own picture. */
const partsOf = (
  { data, y, width, height, isFullRange }: CameraPlanes,
  isDown: boolean,
): readonly number[] => {
  const length = isDown ? height : width;
  const breadth = isDown ? width : height;
  return Array.from({ length: PARTS }, (_, part) => {
    const from = Math.floor((part * length) / PARTS);
    const to = Math.floor(((part + 1) * length) / PARTS);
    let sum = 0;
    for (let along = from; along < to; along++) {
      for (let side = 0; side < breadth; side++) {
        const [row, column] = isDown ? [along, side] : [side, along];
        sum += data[y.offset + row * y.stride + column];
      }
    }
    const value = sum / ((to - from) * breadth);
    return Math.min(
      Math.max(isFullRange ? value / 255 : (value - 16) / 219, 0),
      1,
    );
  });
};

/** Looks at the running camera, frame by frame. */
const createLooker = (
  video: HTMLVideoElement,
  signal: AbortSignal,
): ((isScored: boolean) => Promise<Look>) => {
  const readPlanes = createPlaneReader();
  const score = createScoreStage();
  let canvas: OffscreenCanvas | undefined;

  /** For browsers that do not hand out the camera's own picture. */
  const partsByCanvas = (
    source: VideoFrame,
    isDown: boolean,
  ): readonly number[] => {
    const [width, height] = isDown ? [8, PARTS * 4] : [PARTS * 4, 8];
    canvas ??= new OffscreenCanvas(1, 1);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      throw new Error('no 2D canvas');
    }
    const { displayWidth, displayHeight } = source;
    const area = isDown
      ? [(displayWidth - STRIP) / 2, 0, STRIP, displayHeight]
      : [0, (displayHeight - STRIP) / 2, displayWidth, STRIP];
    context.drawImage(
      source,
      ...(area as [number, number, number, number]),
      0,
      0,
      width,
      height,
    );
    const { data } = context.getImageData(0, 0, width, height);
    const sums = new Float64Array(PARTS);
    for (let i = 0; i < width * height; i++) {
      const along = isDown ? Math.floor(i / width) : i % width;
      sums[along >> 2] +=
        0.2126 * data[i * 4] +
        0.7152 * data[i * 4 + 1] +
        0.0722 * data[i * 4 + 2];
    }
    return Array.from(sums, (sum) => sum / 32 / 255);
  };

  const readStrip = async (
    frame: Frame,
    source: VideoFrame,
    isDown: boolean,
  ): Promise<readonly number[]> => {
    const { width, height } = frame;
    const planes = await readPlanes(
      frame,
      isDown
        ? { x: (width - STRIP) >> 1, y: 0, width: STRIP, height }
        : { x: 0, y: (height - STRIP) >> 1, width, height: STRIP },
    );
    return planes ? partsOf(planes, isDown) : partsByCanvas(source, isDown);
  };

  const nextFrame = (): Promise<{
    readonly source: VideoFrame;
    readonly at: number;
    readonly metadata: VideoFrameCallbackMetadata;
  }> =>
    new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const stop = (reason: unknown): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        video.cancelVideoFrameCallback(handle);
        reject(reason);
      };
      const onAbort = (): void => stop(signal.reason);
      const timer = setTimeout(
        () => stop(new Error('the camera delivered no frame for 3 s')),
        3000,
      );
      signal.addEventListener('abort', onAbort, { once: true });
      const handle = video.requestVideoFrameCallback((_, metadata) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        try {
          const at = performance.now();
          resolve({ source: new VideoFrame(video), at, metadata });
        } catch (error) {
          reject(error);
        }
      });
    });

  return async (isScored) => {
    const { source, at, metadata } = await nextFrame();
    const frame = createFrame({ type: 'video-frame', videoFrame: source });
    try {
      const down = await readStrip(frame, source, true);
      const across = await readStrip(frame, source, false);
      const light = (parts: readonly number[]): readonly number[] =>
        parts.map(toLight);
      const look: Look = {
        at,
        presented: metadata.presentedFrames,
        mediaTime: metadata.mediaTime,
        brightness: mean([...down, ...across]),
        light: mean([...light(down), ...light(across)]),
        down: light(down),
        across: light(across),
      };
      if (!isScored) {
        return look;
      }
      // As large as a page mostly is, so that the desk around it stays out.
      const { width, height } = frame;
      const quad = mapQuad(quadFromSize(frame), ({ x, y }) => ({
        x: width * 0.1 + x * 0.8,
        y: height * 0.1 + y * 0.8,
      }));
      const scored = await score({ frame, quad }, { signal });
      if (!scored.success) {
        throw new Error(scored.error.detail ?? scored.error.code);
      }
      const { noise, sharpness } = scored.value;
      return { ...look, sharpness, ...(noise !== undefined && { noise }) };
    } finally {
      frame.close();
    }
  };
};

const percent = (share: number, digits = 0): string =>
  `${(share * 100).toFixed(digits)} %`;

const describeExposure = ({ time, iso }: Exposure): string =>
  `${Number(time.toFixed(2))} ms at ISO ${Math.round(iso)}`;

const describeChange = (change: VisibleChange | undefined): string =>
  change
    ? `visible after ${change.milliseconds} ms, ${change.frames} frames`
    : 'the picture did not change';

const describeLooks = (looks: readonly Look[], automatic: number): object => {
  const of = (key: 'noise' | 'sharpness'): readonly number[] =>
    looks.flatMap((look) => look[key] ?? []);
  const [first, last] = [looks[0], looks[looks.length - 1]];
  const span = last.mediaTime - first.mediaTime;
  const noises = of('noise');
  const sharpness = of('sharpness');
  const share = (profiles: readonly (readonly number[])[]): string => {
    const value = stripes(profiles);
    return value === undefined ? 'not measured' : percent(value, 2);
  };
  return {
    brightness: `${median(looks.map(({ brightness }) => brightness)).toFixed(3)}, light ${percent(median(looks.map(({ light }) => light)) / automatic)} of automatic`,
    noise: noises.length > 0 ? median(noises).toFixed(4) : 'not measured',
    sharpness:
      sharpness.length > 0
        ? `${median(sharpness).toFixed(4)} (${Math.min(...sharpness).toFixed(4)} to ${Math.max(...sharpness).toFixed(4)})`
        : 'not measured',
    framesPerSecond:
      span > 0
        ? ((last.presented - first.presented) / span).toFixed(1)
        : 'not measured',
    stripesAlongHeight: share(looks.map(({ down }) => down)),
    stripesAlongWidth: share(looks.map(({ across }) => across)),
    wholePictureFlicker: percent(flicker(looks.map(({ light }) => light)), 2),
    looks: looks.length,
  };
};

/** Runs all steps. Whatever happens, the camera is asked to go back to automatic before this ends. */
export const measureExposure = async ({
  track,
  video,
  onStep,
  onEntries,
  signal,
}: MeasureOptions): Promise<ExposureReport> => {
  const begin = performance.now();
  const entries: ReportEntry[] = [];
  const add = (name: string, outcome: Outcome): void => {
    entries.push({ name, outcome });
    onEntries(entries);
  };
  const step = async <T>(
    name: string,
    run: () => Promise<{ readonly value: unknown; readonly result: T }>,
  ): Promise<T | undefined> => {
    if (signal.aborted) {
      return undefined;
    }
    if (performance.now() - begin > TIME_LIMIT) {
      add(name, { status: 'skipped', reason: 'the time was up' });
      return undefined;
    }
    try {
      const { value, result } = await run();
      add(name, { status: 'ok', value });
      return result;
    } catch (error) {
      add(name, { status: 'failed', reason: String(error) });
      return undefined;
    }
  };

  let limits = readLimits(capabilitiesOf(track));
  while (
    'missing' in limits &&
    !signal.aborted &&
    performance.now() - begin < TIME_FOR_CAPABILITIES
  ) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    limits = readLimits(capabilitiesOf(track));
  }
  if ('missing' in limits) {
    add('Exposure settings', {
      status: 'skipped',
      reason: `this camera or browser does not offer ${limits.missing.join(', ')}`,
    });
    return {
      entries,
      verdict: 'not offered',
      text: `Not offered. This camera or browser does not let a page set ${limits.missing.join(', ')}.`,
    };
  }

  const exposureLimits = limits;
  const look = createLooker(video, signal);
  const lookFor = async (
    milliseconds: number,
    isScored: boolean,
  ): Promise<readonly Look[]> => {
    const end = performance.now() + milliseconds;
    const looks: Look[] = [];
    while (looks.length < 4 || performance.now() < end) {
      looks.push(await look(isScored));
    }
    return looks;
  };

  /** Changes something and looks at every frame until the picture is steady again. */
  const change = async (
    run: () => Promise<unknown>,
    { least, most } = SETTLE,
  ): Promise<{
    readonly light: number;
    readonly visible: VisibleChange | undefined;
  }> => {
    // Right before, so that the time counts from the request.
    const before = await look(false);
    let appliedAt: number | undefined;
    let failure: unknown;
    const running = run().then(
      () => (appliedAt = performance.now()),
      (error: unknown) => {
        failure = error;
        appliedAt = 0;
      },
    );
    const start = { ...before, at: performance.now() };
    const samples: Look[] = [];
    try {
      for (;;) {
        samples.push(await look(false));
        const waited =
          appliedAt === undefined ? 0 : performance.now() - appliedAt;
        if (
          appliedAt !== undefined &&
          (waited > most || (waited > least && isSteady(samples)))
        ) {
          break;
        }
      }
    } finally {
      // Settings still under way must not arrive after the return to automatic.
      await running;
    }
    if (failure) {
      throw failure;
    }
    return { light: latestLight(samples), visible: findChange(start, samples) };
  };

  const ways: WayResult[] = [];
  /** Light of the automatic exposure, which everything is compared with. */
  let automaticLight: number | undefined;
  let isAutomaticAgain = false;
  /** Sharpness while moving, by exposure time. */
  const moving = new Map<number, number>();
  try {
    onStep('Hold still. Looking at the automatic exposure ...');
    const automatic = await step('Automatic exposure', async () => {
      // Read first: the numbers are only right before the first change of light.
      const { exposureTime, iso } = settingsOf(track);
      await lookFor(1000, false);
      const looks = await lookFor(LOOK_STILL, true);
      const light = median(looks.map((one) => one.light));
      const time = typeof exposureTime === 'number' ? exposureTime / 10 : 10;
      return {
        value: {
          browserSays: `${time} ms at ISO ${iso ?? 'unknown'}, which may be wrong`,
          ...describeLooks(looks, light),
        },
        result: {
          light,
          guess: { time, iso: typeof iso === 'number' ? iso : 100 },
        },
      };
    });
    if (!automatic) {
      return {
        entries,
        verdict: 'stopped',
        text: 'Stopped: the camera picture could not be read.',
      };
    }

    automaticLight = automatic.light;

    let known: Exposure | undefined;
    let usedWay: Way | undefined;
    /** Finds settings that are as bright as automatic, from what the picture shows. */
    const calibrate = async (way: Way): Promise<Exposure> => {
      let exposure: Exposure = exposureFor(
        FIRST_TIME,
        automatic.guess,
        exposureLimits,
      );
      for (let i = 0; i < 6; i++) {
        const next = exposure;
        const { light } = await change(() => applyExposure(track, next, way));
        const ratio = light / automatic.light;
        if (Math.abs(ratio - 1) < 0.12) {
          break;
        }
        exposure = correctExposure(exposure, ratio, exposureLimits);
      }
      return exposure;
    };
    const tryWay = (way: Way): Promise<WayResult | undefined> =>
      step(`Do the settings work? Given ${way}`, async () => {
        onStep(`Hold still. Trying settings given ${way} ...`);
        const base = known ?? (await calibrate(way));
        const atBase = await change(
          () => applyExposure(track, base, way),
          SETTLE_TEST,
        );
        const short = {
          ...base,
          time: Math.max(base.time / 4, exposureLimits.time.min),
        };
        const atShort = await change(
          () => applyExposure(track, short, way),
          SETTLE_TEST,
        );
        const says = settingsOf(track);
        const other = {
          ...short,
          iso: Math.round(
            base.iso * 2 <= exposureLimits.iso.max
              ? Math.min(base.iso * 4, exposureLimits.iso.max)
              : base.iso / 4,
          ),
        };
        const atOther = await change(
          () => applyExposure(track, other, way),
          SETTLE_TEST,
        );
        const result: WayResult = {
          way,
          followsTime: hasFollowed(
            atShort.light / atBase.light,
            short.time / base.time,
          ),
          followsIso: hasFollowed(
            atOther.light / atShort.light,
            other.iso / short.iso,
          ),
        };
        if (result.followsTime && result.followsIso) {
          known ??= base;
          usedWay ??= way;
        }
        return {
          value: {
            asBrightAsAutomatic: `${describeExposure(base)}, light ${percent(atBase.light / automatic.light)} of automatic`,
            exposureTime: `${describeExposure(short)}: light ${percent(atShort.light / atBase.light)}, expected ${percent(short.time / base.time)}; ${describeChange(atShort.visible)}`,
            iso: `${describeExposure(other)}: light ${percent(atOther.light / atShort.light)}, expected ${percent(other.iso / short.iso)}; ${describeChange(atOther.visible)}`,
            browserSaid: `${String(says['exposureMode'])}, ${Number(says['exposureTime']) / 10} ms, ISO ${String(says['iso'])} after asking for ${describeExposure(short)}`,
            followsExposureTime: result.followsTime ? 'yes' : 'no',
            followsIso: result.followsIso ? 'yes' : 'no',
          },
          result,
        };
      });
    for (const way of ['together', 'one by one', 'growing'] as const) {
      if (way === 'growing' && ways.some(({ followsTime }) => followsTime)) {
        break;
      }
      // Each way has to manage the step from automatic to manual itself.
      if (ways.length > 0) {
        await step(`Back to automatic before "${way}"`, async () => {
          const { visible } = await change(() => backToAutomatic(track));
          return { value: describeChange(visible), result: undefined };
        });
      }
      const result = await tryWay(way);
      if (result) {
        ways.push(result);
      }
    }

    if (known && usedWay) {
      const [base, way] = [known, usedWay];
      const lookAt = (
        time: number,
        milliseconds: number,
        prepare?: () => Promise<unknown>,
      ): Promise<unknown> => {
        const exposure = exposureFor(time, base, exposureLimits);
        return step(
          `${prepare ? 'Moving' : 'Still'}: ${describeExposure(exposure)}`,
          async () => {
            await change(() => applyExposure(track, exposure, way));
            await prepare?.();
            const looks = await lookFor(milliseconds, true);
            if (prepare) {
              moving.set(
                time,
                median(looks.map(({ sharpness = 0 }) => sharpness)),
              );
            }
            return {
              value: {
                ...describeLooks(looks, automatic.light),
                ...(exposure.isLimited && {
                  note: 'the ISO is at its limit, so the light differs',
                }),
              },
              result: undefined,
            };
          },
        );
      };
      for (const time of STILL_TIMES) {
        onStep(`Hold still. Measuring ${time} ms ...`);
        await lookAt(time, LOOK_STILL);
      }
      for (const time of MOVING_TIMES) {
        onStep('Now move the phone slowly from side to side, and keep going.');
        await lookAt(time, LOOK_MOVING, () => lookFor(TIME_TO_MOVE, false));
      }
    }

    onStep('Hold still again. Going back to automatic ...');
    await step('Back to automatic', async () => {
      await lookFor(1000, false);
      if (known && usedWay) {
        // From a dark picture, or nobody could see when automatic takes over.
        const dark = {
          ...known,
          time: Math.max(known.time / 4, exposureLimits.time.min),
        };
        const way = usedWay;
        await change(() => applyExposure(track, dark, way));
      }
      const { visible } = await change(async () => {
        const problem = await backToAutomatic(track);
        if (problem) {
          throw new Error(problem);
        }
      }, SETTLE_TEST);
      return { value: describeChange(visible), result: undefined };
    });
    const { compensation } = exposureLimits;
    if (compensation) {
      await step('Exposure compensation', async () => {
        const lower = Math.max(-2, compensation.min);
        const darker = await change(
          () =>
            apply(track, {
              exposureMode: 'continuous',
              exposureCompensation: lower,
            }),
          SETTLE_TEST,
        );
        const back = await change(() => backToAutomatic(track), SETTLE_TEST);
        return {
          value: {
            asked: `${lower} stops`,
            light: `${percent(darker.light / automatic.light)} of automatic; ${describeChange(darker.visible)}`,
            backToZero: `${percent(back.light / automatic.light)} of automatic; ${describeChange(back.visible)}`,
          },
          result: undefined,
        };
      });
    } else {
      add('Exposure compensation', {
        status: 'skipped',
        reason: 'not offered',
      });
    }
  } finally {
    // Also after an error, when the page is left, and when the time was up.
    const problem = await backToAutomatic(track);
    const { exposureMode } = settingsOf(track);
    let light = 'not measured';
    if (!signal.aborted && automaticLight !== undefined) {
      try {
        const share = latestLight(await lookFor(1000, false)) / automaticLight;
        light = `${percent(share)} of automatic at the start`;
        isAutomaticAgain =
          !problem &&
          exposureMode === 'continuous' &&
          Math.abs(share - 1) < 0.25;
      } catch (error) {
        light = `not measured, ${String(error)}`;
      }
    }
    add('At the end', {
      status: problem ? 'failed' : 'ok',
      ...(problem
        ? { reason: problem }
        : {
            value: {
              mode: exposureMode ?? 'not reported',
              light,
              wholeRun: `${Math.round(performance.now() - begin)} ms`,
            },
          }),
    } as Outcome);
  }
  const { verdict, text } = judge(ways);
  const [slow, fast] = MOVING_TIMES.map((time) => moving.get(time));
  return signal.aborted
    ? { entries, verdict: 'stopped', text: 'Stopped before the end.' }
    : {
        entries,
        verdict,
        text: [
          text,
          ...(slow && fast
            ? [
                `While moving, 10 ms was ${(fast / slow).toFixed(1)} times as sharp as 33 ms.`,
              ]
            : []),
          isAutomaticAgain
            ? 'The camera is back in automatic mode.'
            : 'It is not certain that the camera is back in automatic mode. Close the browser tab to be sure.',
        ].join(' '),
      };
};
