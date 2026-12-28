/** Makes the scanner merge frames in any light, to see on a phone whether they fit over each other. */
import {
  createScanner,
  type Result,
  type ScannerDiagnostic,
  type ScannerError,
  type ScannerOptions,
  type Size,
} from '@syncrea/stillscan';

type CaptureDiagnostic = Extract<
  ScannerDiagnostic,
  { readonly type: 'capture' }
>;

/** Long enough for a slow phone to try about eight frames, short enough to hold still. */
const HOLD = 4000;
/** For finding a page at all. */
const PATIENCE = 20_000;

export interface MergeTest {
  readonly capture: CaptureDiagnostic;
  readonly granted?: Size;
  readonly diagnostics: readonly ScannerDiagnostic[];
}

const unwrap = <T, TError extends ScannerError>(
  result: Result<T> | { readonly success: false; readonly error: TError },
): T => {
  if (!result.success) {
    const { error } = result;
    throw new Error(
      'detail' in error && error.detail
        ? `${error.code}: ${error.detail}`
        : error.code,
    );
  }
  return result.value;
};

/**
 * One capture with the real scanner and a noise limit of 0, so that it merges
 * whatever comes. The picture is thrown away; only numbers are left.
 */
export const runMergeTest = async (
  video: HTMLVideoElement,
  options: Pick<ScannerOptions, 'model' | 'wasmUrl'>,
  onStep: (text: string) => void,
): Promise<MergeTest> => {
  const diagnostics: ScannerDiagnostic[] = [];
  const scanner = createScanner({
    ...options,
    isAutoCaptureEnabled: false,
    capture: { noiseTarget: 0, timeLimit: HOLD, noisyTimeLimit: HOLD },
    onDiagnostic: (diagnostic) => {
      if (diagnostic.type !== 'detection') {
        diagnostics.push(diagnostic);
      }
    },
  });
  try {
    onStep('Starting. Point the camera at a printed page.');
    unwrap(await scanner.start(video));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('no page was found within 20 s')),
        PATIENCE,
      );
      const look = (): void => {
        if (scanner.snapshot.outline) {
          clearTimeout(timer);
          resolve();
        }
      };
      scanner.subscribe(look);
      look();
    });
    const granted = scanner.snapshot.camera?.size;
    onStep('Hold still for four seconds ...');
    unwrap(await scanner.capture());
    const capture = diagnostics.find(
      (diagnostic): diagnostic is CaptureDiagnostic =>
        diagnostic.type === 'capture',
    );
    if (!capture) {
      throw new Error('the capture reported nothing');
    }
    return { capture, diagnostics, ...(granted && { granted }) };
  } finally {
    scanner.dispose();
  }
};
