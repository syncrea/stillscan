import type {
  PageInfo,
  PageRotation,
  Result,
  Scanner,
} from '@syncrea/stillscan';

export interface RotationUnderWay {
  /** What the person wants, after all taps so far. */
  readonly rotation: PageRotation;
  /** Resolves when the scanner has answered, also when it failed. */
  readonly ended: Promise<void>;
}

/**
 * The last wanted rotation per page, while the scanner works on it. Kept
 * outside of the review, because the scanner element makes a new review when
 * the person comes back from the corners.
 */
const rotations = new WeakMap<Scanner, Map<string, RotationUnderWay>>();

export const rotationUnderWay = (
  scanner: Scanner,
  pageId: string,
): RotationUnderWay | undefined => rotations.get(scanner)?.get(pageId);

/**
 * Rotates a page by a quarter, counted from the last wanted rotation, so that
 * no fast tap is lost. Every call is passed on at once: the scanner runs them
 * in turn, and since they are absolute, the last one decides.
 *
 * @returns `undefined` when a later call has taken over; that one has the result.
 */
export const rotateFurther = async (
  scanner: Scanner,
  pageId: string,
): Promise<Result<PageInfo> | undefined> => {
  const ofScanner =
    rotations.get(scanner) ?? new Map<string, RotationUnderWay>();
  rotations.set(scanner, ofScanner);
  const from =
    ofScanner.get(pageId)?.rotation ??
    scanner.snapshot.pages.find(({ id }) => id === pageId)?.rotation ??
    0;
  const rotation = ((from + 90) % 360) as PageRotation;
  let end = (): void => undefined;
  const ended = new Promise<void>((resolve) => {
    end = resolve;
  });
  const request: RotationUnderWay = { rotation, ended };
  ofScanner.set(pageId, request);
  try {
    const result = await scanner.setRotation(pageId, rotation);
    return ofScanner.get(pageId) === request ? result : undefined;
  } finally {
    if (ofScanner.get(pageId) === request) {
      ofScanner.delete(pageId);
    }
    end();
  }
};
