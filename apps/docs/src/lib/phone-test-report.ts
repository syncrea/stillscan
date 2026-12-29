/**
 * What the phone test writes into its file, and how to read it again. The one
 * home of the format: the page builds it, and the device lab loads this file to
 * compare phones. Node has to run it as it is, so it only imports types.
 */
import type {
  CaptureStep,
  ErrorCode,
  HintCode,
  PageInfo,
  Rect,
  ScannerDiagnostic,
  Size,
} from '@syncrea/stillscan';

export const REPORT_FORMAT = 'stillscan-phone-test';
/** Goes up when an older reader would misunderstand the file. */
export const REPORT_VERSION = 1;

export type StepId = 'lying' | 'moving' | 'dim' | 'merging';

export const STEP_NAMES: Readonly<Record<StepId, string>> = {
  lying: 'Page lying still',
  moving: 'Moving hand',
  dim: 'Dim light',
  merging: 'Merging test',
};

export const STEP_IDS = Object.keys(STEP_NAMES) as readonly StepId[];

export type Answer = 'yes' | 'partly' | 'no';

export type CaptureDiagnostic = Extract<
  ScannerDiagnostic,
  { readonly type: 'capture' }
>;

/** Without the looks for a page, of which there are several a second. */
export type LoggedDiagnostic = Exclude<
  ScannerDiagnostic,
  { readonly type: 'detection' }
>;

/** Something that went wrong, as the scanner or the browser names it. */
export interface StepError {
  readonly code:
    | ErrorCode
    /** The scripts of the scanner did not arrive. */
    | 'scripts-not-loaded'
    /** The page was loaded again while the camera was open. */
    | 'page-reloaded'
    /** The same, but the page never heard that it had to end: most likely a crash. */
    | 'page-crashed'
    /** An exception nobody expected. */
    | 'unexpected';
  readonly detail?: string;
  readonly granted?: Size;
  /** The first attempt is 1. */
  readonly attempt: number;
}

/** What one step found out. Times are in milliseconds from the tap that opened the camera. */
export interface StepReport {
  readonly id: StepId;
  readonly outcome: 'open' | 'done' | 'skipped';
  /** How often the camera was opened. Everything but `errors` is from the last time. */
  readonly attempts: number;
  /** Size of the live picture. */
  readonly granted?: Size;
  readonly cameraAfter?: number;
  /** When pages could be found. 0 when the model was there already. */
  readonly modelAfter?: number;
  readonly firstFoundAfter?: number;
  readonly pageAfter?: number;
  readonly looks?: {
    readonly count: number;
    readonly found: number;
    /** Median time in the worker. */
    readonly milliseconds: number;
    /** Median time with all waiting. */
    readonly roundTrip: number;
  };
  readonly hints: readonly {
    readonly after: number;
    readonly hint: HintCode | 'none';
  }[];
  /** Nobody can rotate a page in the test. */
  readonly page?: Omit<PageInfo, 'id' | 'rotation'> & {
    /** Of the file an app would get. Left out when it could not be written. */
    readonly byteSize?: number;
  };
  readonly answers: { readonly edges?: Answer; readonly reading?: Answer };
  readonly errors: readonly StepError[];
  readonly heapMegabytes?: number;
  readonly diagnostics: readonly LoggedDiagnostic[];
}

/** How many pages the long test takes with each setting. */
export const SCANS_PER_ROUND = 10;

export type EnduranceMemory = 'auto' | 'low';

/** One round of the long test: many pages in a row with one setting for the memory. */
export interface EnduranceRound {
  readonly memory: EnduranceMemory;
  readonly outcome:
    'running' | 'done' | 'stopped' | 'page-reloaded' | 'page-crashed';
  /** Size of the live picture when the round began, or after the camera was started again. */
  readonly granted?: Size;
  readonly scans: readonly {
    /** From the shutter to the finished page, or to the failure. */
    readonly milliseconds: number;
    readonly isDetected?: boolean;
    /** Where the time went. */
    readonly steps?: Extract<
      ScannerDiagnostic,
      { readonly type: 'capture' }
    >['steps'];
    /** What all pages took after this one was packed. */
    readonly pageBytes?: number;
    readonly error?: ErrorCode;
  }[];
  /** The scanner found the phone to be slow in this round. */
  readonly isSlowPhone?: boolean;
  readonly graphicsLost: number;
  readonly cameraRestarts: number;
  /** What all pages took at last. An estimate from their sizes. */
  readonly pageBytes?: number;
  /** Why the camera did not start. */
  readonly error?: ErrorCode;
}

/** What the camera says about itself, without its name and id. */
export interface CameraFacts {
  readonly settings: Readonly<Record<string, unknown>>;
  readonly capabilities: Readonly<Record<string, unknown>>;
}

/**
 * How a frame of the running camera lies compared to what the video shows.
 * iPhones gave frames on their side without a word about it.
 */
export interface FrameFacts {
  /** Of the video element. */
  readonly video: Size;
  /** Turn of the screen in degrees, and its name. */
  readonly screenAngle?: number;
  readonly screenType?: string;
  /** Of `new VideoFrame(video)`. Left out when the browser could not make one. */
  readonly frame?: {
    readonly coded: Size;
    readonly display: Size;
    readonly format: string | null;
    /** Left out by browsers that do not tell. */
    readonly rotation?: number;
  };
  /** The time the browser told for a few pictures in a row, in milliseconds. Some tell 0 for all of a live camera. */
  readonly times?: readonly number[];
}

export interface PhoneFacts {
  /** From the browser, or typed by the person. */
  readonly model?: string;
  readonly isModelTyped: boolean;
  readonly system: string;
  readonly browser: string;
  /** Another app that shows the page, such as a messenger. */
  readonly insideApp?: string;
  readonly userAgent: string;
  readonly cores?: number;
  readonly memoryGigabytes?: number;
  readonly screen: Size & { readonly pixelRatio: number };
}

/** What the browser can do, as far as the page can tell without the scanner. */
export interface SupportFacts {
  readonly isSecure: boolean;
  readonly hasCameraAccess: boolean;
  readonly webgl2: boolean;
  /** Name of the graphics chip. */
  readonly graphics?: string;
  /** What the graphics chip can take at most, in pixels. */
  readonly graphicsLimits?: {
    readonly texture: number;
    readonly renderbuffer: number;
  };
  readonly wasm: boolean;
  readonly wasmSimd: boolean;
  readonly videoFrame: boolean;
  readonly offscreenCanvas: boolean;
  readonly canShareFile: boolean;
}

export interface PhoneTestReport {
  readonly format: typeof REPORT_FORMAT;
  readonly version: typeof REPORT_VERSION;
  readonly createdAt: string;
  /** Seconds from the start of the test to its end. */
  readonly duration: number;
  /** Package versions do not tell two deployments apart; the build does. */
  readonly site: {
    readonly build: string;
    readonly sdkVersion: string;
    readonly model: string;
  };
  readonly phone: PhoneFacts;
  readonly support: SupportFacts;
  readonly camera?: CameraFacts;
  readonly frame?: FrameFacts;
  readonly steps: readonly StepReport[];
  /** The long test, for those who did it. */
  readonly endurance?: readonly EnduranceRound[];
  /** What the scanner reported before the first step, such as loading its model. */
  readonly diagnostics: readonly LoggedDiagnostic[];
  readonly remarks?: string;
  readonly hasPictures: boolean;
}

export type Row = Readonly<Record<string, string>>;

// --- the readable part --------------------------------------------------------

const NOTHING = '–';

const milliseconds = (value: number | undefined): string =>
  value === undefined
    ? NOTHING
    : value < 1000
      ? `${Math.round(value)} ms`
      : `${(value / 1000).toFixed(1)} s`;

const pixels = (size: Size | undefined): string =>
  size ? `${size.width} × ${size.height}` : NOTHING;

export const captureOf = (step: StepReport): CaptureDiagnostic | undefined =>
  step.diagnostics
    .filter(
      (diagnostic): diagnostic is CaptureDiagnostic =>
        diagnostic.type === 'capture',
    )
    .at(-1);

/** The common part of two rectangles, as a share of the smaller one. */
const overlapOf = (a: Rect, b: Rect): number => {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return (
    (Math.max(width, 0) * Math.max(height, 0)) /
    Math.min(a.width * a.height, b.width * b.height)
  );
};

/** How many of the tried frames fitted over each other, and why the others did not. */
export const describeMerging = (
  timeline: readonly CaptureStep[],
): string | undefined => {
  const tried = timeline.filter(({ step }) => step === 'align');
  if (tried.length === 0) {
    return undefined;
  }
  const reasons = tried.flatMap(
    ({ misalignment }) => misalignment?.reason ?? [],
  );
  const counts = [...new Set(reasons)].map(
    (reason) =>
      `${reasons.filter((other) => other === reason).length} ${reason}`,
  );
  const overlaps = tried.flatMap(({ parts }) =>
    parts ? [overlapOf(...parts)] : [],
  );
  return [
    `${tried.length - reasons.length} of ${tried.length} fitted`,
    ...counts,
    ...(reasons.length > 0 && overlaps.length > 0
      ? [`least overlap ${Math.round(Math.min(...overlaps) * 100)} %`]
      : []),
  ].join(', ');
};

/** Paper brighter than this loses thin and light print. */
const TOO_BRIGHT = 0.85;
/** Below this the scanner asks for more light. */
const TOO_DARK = 0.25;

const describeBrightness = (value: number | undefined): string =>
  value === undefined
    ? NOTHING
    : [
        value.toFixed(2),
        ...(value > TOO_BRIGHT ? ['too bright'] : []),
        ...(value < TOO_DARK ? ['dark'] : []),
      ].join(', ');

const describeResult = ({ outcome, page, attempts }: StepReport): string =>
  [
    outcome === 'open' ? 'not done' : outcome,
    ...(page?.source.type === 'import' ? ['with a photo'] : []),
    ...(attempts > 1 ? [`${attempts} attempts`] : []),
  ].join(', ');

const describeFinding = ({
  firstFoundAfter,
  cameraAfter = 0,
  looks,
}: StepReport): string =>
  firstFoundAfter !== undefined
    ? `after ${milliseconds(Math.max(0, firstFoundAfter - cameraAfter))}`
    : looks
      ? `no, ${looks.count} looks`
      : NOTHING;

/** One line of the table about the steps. */
export const describeStep = (step: StepReport): Row => {
  const capture = captureOf(step);
  const {
    held,
    taken,
    total,
    light,
    origin,
    brightness,
    timeline = [],
  } = capture ?? {};
  const sharpness = timeline.flatMap(({ sharpness: value }) => value ?? []);
  const left = origin?.strategy === 'stacked' ? origin.noise : undefined;
  return {
    Step: STEP_NAMES[step.id],
    Result: describeResult(step),
    'Edges right': step.answers.edges ?? NOTHING,
    'Easy to read': step.answers.reading ?? NOTHING,
    'Page found': describeFinding(step),
    Shutter: capture ? capture.trigger : NOTHING,
    'Held still': milliseconds(
      held === undefined || taken === undefined ? undefined : held + taken,
    ),
    'Picture taken': milliseconds(taken),
    'Page ready': milliseconds(total),
    Noise:
      light?.noise === undefined
        ? NOTHING
        : [light.noise, ...(left === undefined ? [] : [left])]
            .map((value) => value.toFixed(4))
            .join(' → '),
    Brightness: describeBrightness(light?.brightness),
    'From picture to page': brightness
      ? [brightness.source, brightness.straightened, brightness.finished]
          .map((value) => value?.toFixed(2) ?? NOTHING)
          .join(' → ')
      : NOTHING,
    Sharpness:
      sharpness.length > 0 ? Math.max(...sharpness).toFixed(3) : NOTHING,
    'Made of': origin
      ? origin.strategy === 'stacked'
        ? `${origin.frameCount} frames, ${origin.stopReason}`
        : `one frame, ${origin.reason}`
      : NOTHING,
    Merging: describeMerging(timeline) ?? NOTHING,
  };
};

/** How many pages came out, how fast at the start and at the end, and what went wrong. */
export const describeEndurance = (
  rounds: readonly EnduranceRound[] | undefined,
  memory: EnduranceMemory,
): string => {
  const round = rounds?.find((one) => one.memory === memory);
  if (!round) {
    return 'not done';
  }
  const { scans, outcome, graphicsLost, cameraRestarts, pageBytes } = round;
  const good = scans.filter(({ error }) => !error);
  const failed = scans.flatMap(({ error }, i) => (error ? [i + 1] : []));
  const [first, last] = [good.at(0), good.at(-1)];
  return [
    `${good.length} of ${scans.length} pages`,
    ...(outcome === 'done' ? [] : [`${outcome} after ${scans.length}`]),
    ...(round.error ? [round.error] : []),
    ...(failed.length > 0 ? [`failed: ${failed.join(', ')}`] : []),
    ...(first && last
      ? [
          `${milliseconds(first.milliseconds)} → ${milliseconds(last.milliseconds)}`,
        ]
      : []),
    `graphics lost ${graphicsLost}`,
    ...(round.isSlowPhone ? ['slow phone'] : []),
    ...(cameraRestarts > 0 ? [`camera restarts ${cameraRestarts}`] : []),
    ...(round.granted ? [`camera ${pixels(round.granted)}`] : []),
    ...(pageBytes === undefined
      ? []
      : [`pages ${Math.round(pageBytes / 1_000_000)} MB`]),
  ].join(', ');
};

const describeFrame = (facts: FrameFacts | undefined): string => {
  if (!facts) {
    return NOTHING;
  }
  const { video, frame, screenAngle, times } = facts;
  return [
    `video ${pixels(video)}`,
    ...(frame
      ? [
          `frame ${pixels(frame.display)}`,
          frame.format ?? 'no format',
          frame.rotation === undefined
            ? 'rotation not told'
            : `rotation ${frame.rotation}°`,
        ]
      : ['no frame']),
    ...(screenAngle === undefined ? [] : [`screen ${screenAngle}°`]),
    ...(times ? [`times ${times.join(' ')} ms`] : []),
  ].join(', ');
};

/** The phone and the visit, by name. */
export const describePhone = ({
  phone,
  support,
  camera,
  frame,
  steps,
  diagnostics,
  endurance,
  site,
  duration,
}: PhoneTestReport): Row => {
  const all = [...diagnostics, ...steps.flatMap((step) => step.diagnostics)];
  const loaded = all.find(({ type }) => type === 'model-loaded');
  const turns = all.flatMap((one) =>
    one.type === 'frames-turned'
      ? [
          `${one.turn}° (${one.difference.toFixed(1)} against ${one.otherDifference.toFixed(1)})`,
        ]
      : [],
  );
  const restarts = all.flatMap((one) =>
    one.type === 'camera-restarted' ? [one.reason] : [],
  );
  const granted = steps.find((step) => step.granted)?.granted;
  const missing = [
    ...(support.isSecure ? [] : ['a secure page']),
    ...(support.hasCameraAccess ? [] : ['camera access']),
    ...(support.webgl2 ? [] : ['WebGL2']),
    ...(support.wasm && support.wasmSimd ? [] : ['WebAssembly with SIMD']),
  ];
  const modes = camera?.capabilities['exposureMode'];
  return {
    Phone: `${phone.model ?? 'unknown'}${phone.isModelTyped ? ' (typed)' : ''}`,
    System: phone.system,
    Browser: phone.insideApp
      ? `${phone.browser}, inside ${phone.insideApp}`
      : phone.browser,
    Camera: pixels(granted),
    'Camera on': milliseconds(
      steps.find(({ cameraAfter }) => cameraAfter !== undefined)?.cameraAfter,
    ),
    'Model ready':
      loaded?.type === 'model-loaded'
        ? milliseconds(loaded.milliseconds)
        : NOTHING,
    Graphics: support.graphics ?? (support.webgl2 ? 'WebGL2' : NOTHING),
    'Graphics lost': String(
      all.filter(({ type }) => type === 'graphics-lost').length,
    ),
    'Camera restarts':
      restarts.length > 0
        ? `${restarts.length}: ${[...new Set(restarts)].join(', ')}`
        : 'none',
    Frames: describeFrame(frame),
    'Turn found': turns.length > 0 ? turns.join(', ') : NOTHING,
    'Slow phone': all.some(({ type }) => type === 'slow-phone') ? 'yes' : 'no',
    Missing: missing.length > 0 ? missing.join(', ') : 'nothing',
    Merging:
      describeMerging(
        steps
          .filter(({ id }) => id === 'merging')
          .flatMap((step) => captureOf(step)?.timeline ?? []),
      ) ?? 'not tried',
    'Long test': describeEndurance(endurance, 'auto'),
    'Long test, saving memory': describeEndurance(endurance, 'low'),
    'Exposure by hand': !camera
      ? 'unknown'
      : Array.isArray(modes) && modes.includes('manual')
        ? 'offered'
        : 'not offered',
    'Whole test': `${Math.round(duration)} s`,
    'Site build': site.build,
  };
};

/** Every error with the step it belongs to. */
export const describeErrors = ({
  steps,
}: Pick<PhoneTestReport, 'steps'>): readonly string[] =>
  steps.flatMap(({ id, errors, diagnostics }) => [
    ...errors.map(({ code, detail, granted, attempt }) =>
      [
        `${STEP_NAMES[id]}, attempt ${attempt}: ${code}`,
        ...(granted ? [`the camera gives ${pixels(granted)}`] : []),
        ...(detail ? [detail] : []),
      ].join(', '),
    ),
    ...diagnostics.flatMap((diagnostic) =>
      diagnostic.type === 'problem'
        ? [
            [
              `${STEP_NAMES[id]}, worked around: ${diagnostic.step}`,
              diagnostic.code,
              diagnostic.detail,
            ]
              .filter(Boolean)
              .join(', '),
          ]
        : [],
    ),
  ]);

// --- reading a file -----------------------------------------------------------

export type ReadResult =
  | { readonly success: true; readonly report: PhoneTestReport }
  | {
      readonly success: false;
      readonly error: 'no-report' | 'damaged' | 'unknown-version';
    };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Checks what the readers here rely on, not every field. */
const isReport = (value: unknown): value is PhoneTestReport =>
  isRecord(value) &&
  isRecord(value['phone']) &&
  isRecord(value['support']) &&
  isRecord(value['site']) &&
  typeof value['duration'] === 'number' &&
  Array.isArray(value['diagnostics']) &&
  Array.isArray(value['steps']) &&
  value['steps'].length === STEP_IDS.length &&
  value['steps'].every(
    (step: unknown, i) =>
      isRecord(step) &&
      step['id'] === STEP_IDS[i] &&
      isRecord(step['answers']) &&
      Array.isArray(step['errors']) &&
      Array.isArray(step['diagnostics']),
  );

/** Reads a result file, or the text that people copy where they cannot save one. */
export const readReport = (content: string): ReadResult => {
  const embedded =
    /<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(content);
  const start = content.indexOf(`{"format":"${REPORT_FORMAT}"`);
  const json =
    embedded?.[1] ??
    (start >= 0
      ? content.slice(start, content.lastIndexOf('}') + 1)
      : undefined);
  if (json === undefined) {
    return { success: false, error: 'no-report' };
  }
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    // Messengers cut long texts.
    return { success: false, error: 'damaged' };
  }
  if (!isRecord(value) || value['format'] !== REPORT_FORMAT) {
    return { success: false, error: 'no-report' };
  }
  if (value['version'] !== REPORT_VERSION) {
    return { success: false, error: 'unknown-version' };
  }
  return isReport(value)
    ? { success: true, report: value }
    : { success: false, error: 'damaged' };
};
