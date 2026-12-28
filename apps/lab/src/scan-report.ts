import type {
  CaptureStep,
  DownloadTiming,
  Misalignment,
  ScannerDiagnostic,
  Size,
} from '@syncrea/stillscan';
import { formatReport, summarize, type ReportEntry } from './report';
import { RESOLUTION_NAMES, type Resolution } from './resolution';

/** Everything that is known about a run of the scan page. */
export interface ScanLog {
  readonly device: unknown;
  /** Name of the model that looks for pages. */
  readonly model?: string;
  readonly requested?: Resolution;
  readonly granted?: Size;
  /** Milliseconds from the tap on Start to the running picture. */
  readonly firstPicture?: number;
  /** Milliseconds from the tap on Start to the first outline. */
  readonly firstOutline?: number;
  readonly heapMegabytes?: number | string;
  readonly diagnostics: readonly ScannerDiagnostic[];
  readonly errors: readonly string[];
}

type Diagnostic<T extends ScannerDiagnostic['type']> = Extract<
  ScannerDiagnostic,
  { readonly type: T }
>;

const milliseconds = (value: number | undefined): string =>
  value === undefined ? 'not yet' : `${Math.round(value)} ms`;

const steps = (times: object): Record<string, string> =>
  Object.fromEntries(
    Object.entries(times).map(([name, time]) => [
      name,
      milliseconds(time as number),
    ]),
  );

/** How long a file took, and whether it came from the network, compressed, or from the cache. */
export const describeDownload = ({
  milliseconds: time,
  bytes,
  transferred,
}: DownloadTiming): string => {
  const megabytes = (value: number): string => `${(value / 1e6).toFixed(1)} MB`;
  const way =
    transferred === undefined
      ? 'the browser does not tell how'
      : transferred === 0
        ? 'from the cache'
        : `${megabytes(transferred)} over the network`;
  return `${Math.round(time)} ms, ${megabytes(bytes)}, ${way}`;
};

/** Why a frame could not be merged, in one line. */
const describeMisalignment = ({
  reason,
  features,
  tracked,
  agreeing,
  residual,
  uncertainty,
  moved,
}: Misalignment): string =>
  [
    `not merged: ${reason}`,
    `${features} places`,
    `${tracked} found again`,
    `${agreeing} agree`,
    ...(residual === undefined ? [] : [`off by ${residual.toFixed(2)} px`]),
    ...(uncertainty === undefined
      ? []
      : [`uncertain by ${uncertainty.toFixed(2)} px`]),
    ...(moved === undefined ? [] : [`page moved ${Math.round(moved)} px`]),
  ].join(', ');

/** How many of the frames that were tried fitted over each other. Nothing when none was tried. */
export const describeMerging = (
  timeline: readonly CaptureStep[],
): string | undefined => {
  const tried = timeline.filter(({ step }) => step === 'align');
  const reasons = tried.flatMap(
    ({ misalignment }) => misalignment?.reason ?? [],
  );
  const counts = [...new Set(reasons)].map(
    (reason) =>
      `${reasons.filter((other) => other === reason).length} ${reason}`,
  );
  return tried.length === 0
    ? undefined
    : [
        `${tried.length - reasons.length} of ${tried.length} frames fitted`,
        ...counts,
      ].join(', ');
};

/** The numbers of a run as text. */
export const formatScanReport = ({
  device,
  model,
  requested,
  granted,
  firstPicture,
  firstOutline,
  heapMegabytes = 'not available',
  diagnostics,
  errors,
}: ScanLog): string => {
  const all = <T extends ScannerDiagnostic['type']>(
    type: T,
  ): readonly Diagnostic<T>[] =>
    diagnostics.filter(
      (diagnostic): diagnostic is Diagnostic<T> => diagnostic.type === type,
    );
  const detections = all('detection');
  const memory = all('memory').at(-1);
  const work = diagnostics.filter(
    (
      diagnostic,
    ): diagnostic is Diagnostic<'corners' | 'enhancement' | 'import'> =>
      ['corners', 'enhancement', 'import'].includes(diagnostic.type),
  );
  const entry = (name: string, value: unknown): ReportEntry => ({
    name,
    outcome: { status: 'ok', value },
  });
  const entries: readonly ReportEntry[] = [
    entry('Scan', {
      ...(model && { model }),
      requested: requested ? RESOLUTION_NAMES[requested] : 'nothing yet',
      granted: granted ? `${granted.width} x ${granted.height}` : 'nothing',
      firstPictureAfter: milliseconds(firstPicture),
      firstOutlineAfter: milliseconds(firstOutline),
    }),
    ...all('model-loaded')
      .slice(-1)
      .map(({ milliseconds: total, modelFile, wasmFile, ...parts }) =>
        entry('Loading the model', {
          total: milliseconds(total),
          modelFile: describeDownload(modelFile),
          wasmFile: describeDownload(wasmFile),
          compileRuntime: milliseconds(parts.compile),
          createSession: milliseconds(parts.session),
          firstRun: milliseconds(parts.firstRun),
        }),
      ),
    ...(detections.length > 0
      ? [
          entry('Detection', {
            inTheWorker: summarize(
              detections.map((detection) => detection.milliseconds),
            ),
            withAllWaiting: summarize(
              detections.map(({ roundTrip }) => roundTrip),
            ),
            pageFound: `${detections.filter(({ found }) => found).length} of ${detections.length}`,
          }),
        ]
      : []),
    ...all('capture').map(
      (
        {
          trigger,
          origin,
          framesSeen,
          light,
          held,
          taken,
          total,
          steps: times,
          timeline,
        },
        i,
      ) =>
        entry(`Capture ${i + 1}, ${trigger}`, {
          // What a person feels: from the first frame that showed the page at rest.
          stillToShutter:
            held === undefined ? 'no page was in view' : milliseconds(held),
          stillToPictureTaken:
            held === undefined
              ? 'no page was in view'
              : milliseconds(held + taken),
          shutterToPictureTaken: milliseconds(taken),
          shutterToPage: milliseconds(total),
          strategy: origin.strategy,
          framesUsed: `${origin.frameCount} of ${framesSeen} looked at`,
          stopReason: origin.stopReason,
          ...(describeMerging(timeline) && {
            merging: describeMerging(timeline),
          }),
          ...(origin.strategy === 'stacked'
            ? { noise: origin.noise.toFixed(4) }
            : { fallbackReason: origin.reason }),
          light: {
            noiseOfOneFrame: light.noise?.toFixed(4) ?? 'not measured',
            brightness: light.brightness?.toFixed(2) ?? 'not measured',
            iso: light.iso ?? 'not reported by this browser',
            exposureTime:
              light.exposureTime === undefined
                ? 'not reported by this browser'
                : `${light.exposureTime.toFixed(1)} ms`,
          },
          steps: steps(times),
          timeline: timeline.map(
            ({
              step,
              worker,
              start,
              duration,
              sharpness,
              noise,
              misalignment,
            }) =>
              [
                `${Math.round(start)} ms: ${step} ${Math.round(duration)} ms (${worker})`,
                ...(sharpness === undefined
                  ? []
                  : [`sharpness ${sharpness.toFixed(3)}`]),
                ...(noise === undefined ? [] : [`noise ${noise.toFixed(4)}`]),
                ...(misalignment ? [describeMisalignment(misalignment)] : []),
              ].join(', '),
          ),
        }),
    ),
    ...work.map(({ type, total, steps: times }) =>
      entry(type, { total: milliseconds(total), ...steps(times) }),
    ),
    ...all('export').map(({ total, byteSize }) =>
      entry('export', {
        total: milliseconds(total),
        size: `${(byteSize / 1e6).toFixed(2)} MB`,
      }),
    ),
    entry('Memory', {
      pages: memory
        ? `${Math.round(memory.pageBytes / 1e6)} MB`
        : 'no pages yet',
      heapMegabytes,
    }),
    entry('Device', device),
    ...(errors.length > 0 ? [entry('Errors', errors)] : []),
    ...(all('problem').length > 0
      ? [
          entry(
            'Problems the scanner worked around or returned',
            all('problem')
              .slice(-30)
              .map(({ step, code, detail }) =>
                [step, code, detail].filter(Boolean).join(': '),
              ),
          ),
        ]
      : []),
  ];
  return formatReport(entries);
};
