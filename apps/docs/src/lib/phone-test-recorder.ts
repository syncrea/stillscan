/** Writes down what the scanner does during one step of the phone test. */
import type {
  PageInfo,
  ScannerDiagnostic,
  ScannerError,
  ScannerSnapshot,
} from '@syncrea/stillscan';

import type {
  LoggedDiagnostic,
  StepError,
  StepId,
  StepReport,
} from './phone-test-report';

/** Enough to see why a page was not found. Someone who never finds one could fill the storage. */
const MAX_HINTS = 60;
const MAX_DIAGNOSTICS = 100;

type Detection = Extract<ScannerDiagnostic, { readonly type: 'detection' }>;

const median = (values: readonly number[]): number =>
  Math.round([...values].sort((a, b) => a - b)[values.length >> 1] ?? 0);

/** A step nobody has tried yet. */
export const createStep = (id: StepId): StepReport => ({
  id,
  outcome: 'open',
  attempts: 0,
  hints: [],
  answers: {},
  errors: [],
  diagnostics: [],
});

export interface StepRecorder {
  readonly onSnapshot: (snapshot: ScannerSnapshot) => void;
  readonly onDiagnostic: (diagnostic: ScannerDiagnostic) => void;
  readonly onError: (
    error: ScannerError | Pick<StepError, 'code' | 'detail'>,
  ) => void;
  readonly onPage: (page: PageInfo) => void;
  /** The size of its file in bytes, once it is written. */
  readonly onFile: (byteSize: number) => void;
  /** The step with everything known so far. */
  readonly step: () => StepReport;
}

/**
 * Begins another attempt at a step. Only the errors of earlier ones stay.
 *
 * @param now - The time in milliseconds, for example `performance.now`.
 */
export const recordStep = (
  before: StepReport,
  now: () => number,
): StepRecorder => {
  const start = now();
  const attempt = before.attempts + 1;
  let step: StepReport = {
    ...createStep(before.id),
    attempts: attempt,
    errors: before.errors,
  };
  let detections: readonly Detection[] = [];
  const elapsed = (): number => Math.round(now() - start);

  const onSnapshot = ({
    status,
    camera,
    outline,
    hint: shown,
    pageFinding,
  }: ScannerSnapshot): void => {
    const after = elapsed();
    const hint = shown ?? 'none';
    step = {
      ...step,
      ...(camera && {
        granted: camera.size,
        cameraAfter: step.cameraAfter ?? after,
      }),
      ...(pageFinding.status === 'ready' && {
        modelAfter: step.modelAfter ?? after,
      }),
      ...(outline && { firstFoundAfter: step.firstFoundAfter ?? after }),
    };
    if (
      status !== 'idle' &&
      status !== 'starting' &&
      step.hints.at(-1)?.hint !== hint &&
      step.hints.length < MAX_HINTS
    ) {
      step = { ...step, hints: [...step.hints, { after, hint }] };
    }
  };

  return {
    onSnapshot,
    onDiagnostic: (diagnostic) => {
      if (diagnostic.type === 'detection') {
        detections = [...detections, diagnostic];
      } else {
        const logged: readonly LoggedDiagnostic[] = [
          ...step.diagnostics,
          diagnostic,
        ];
        step = { ...step, diagnostics: logged.slice(-MAX_DIAGNOSTICS) };
      }
    },
    onError: (error) => {
      step = { ...step, errors: [...step.errors, { ...error, attempt }] };
    },
    onPage: ({
      source,
      isDetected,
      quad,
      sourceSize,
      proportions,
      size,
      enhancement,
    }) => {
      const page = {
        source,
        isDetected,
        quad,
        sourceSize,
        proportions,
        size,
        enhancement,
      };
      step = { ...step, outcome: 'done', pageAfter: elapsed(), page };
    },
    onFile: (byteSize) => {
      step = {
        ...step,
        ...(step.page && { page: { ...step.page, byteSize } }),
      };
    },
    step: () => ({
      ...step,
      ...(detections.length > 0 && {
        looks: {
          count: detections.length,
          found: detections.filter(({ found }) => found).length,
          milliseconds: median(detections.map((one) => one.milliseconds)),
          roundTrip: median(detections.map((one) => one.roundTrip)),
        },
      }),
    }),
  };
};
