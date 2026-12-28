import type {
  EnhancementPreset,
  PageInfo,
  ScannerDiagnostic,
  Size,
} from '@syncrea/stillscan';
import { formatReport } from './report';

/** What the lab knows about a finished page. */
export interface FinishedPage {
  readonly info: PageInfo;
  /** Size of the live picture when the page was taken. Left out for a photo. */
  readonly granted?: Size;
  /** Of the file, in bytes. */
  readonly byteSize: number;
}

export type Facts = Readonly<Record<string, string>>;

const pixels = ({ width, height }: Size): string => `${width} x ${height}`;

const milliseconds = (value: number): string => `${Math.round(value)} ms`;

export const lookOf = ({ enhancement }: PageInfo): EnhancementPreset | 'own' =>
  'preset' in enhancement ? enhancement.preset : 'own';

/** The technical facts about a page, by name. */
export const pageFacts = (
  { info, granted, byteSize }: FinishedPage,
  diagnostics: readonly ScannerDiagnostic[],
): Facts => {
  const { source, isDetected, proportions, size, sourceSize } = info;
  const shared: Facts = {
    'Page found': isDetected ? 'yes' : 'no, this is the whole picture',
    Shape: `${proportions.format}, ${proportions.aspectRatio.toFixed(3)}`,
    'Page image': pixels(size),
    'Kept source picture': pixels(sourceSize),
    File: `${(byteSize / 1e6).toFixed(2)} MB`,
    Look: lookOf(info),
  };
  if (source.type === 'import') {
    return { Origin: 'photo', ...shared };
  }
  const { capture } = source;
  // The page and the diagnostic hold the same object.
  const measured = diagnostics.find(
    (diagnostic) =>
      diagnostic.type === 'capture' && diagnostic.origin === capture,
  );
  return {
    'Camera granted': granted ? pixels(granted) : 'unknown',
    Strategy: capture.strategy,
    'Frames used': String(capture.frameCount),
    'Stopped because': capture.stopReason,
    ...(capture.strategy === 'stacked'
      ? { Noise: capture.noise.toFixed(4) }
      : { 'Fell back because': capture.reason }),
    ...(measured?.type === 'capture' && {
      Trigger: measured.trigger,
      'Frames looked at': String(measured.framesSeen),
      ...(measured.held !== undefined && {
        'Held still until taken': milliseconds(measured.held + measured.taken),
      }),
      'Shutter to picture taken': milliseconds(measured.taken),
      'Shutter to page': milliseconds(measured.total),
    }),
    ...shared,
  };
};

/** The facts about all pages as text, for the report. */
export const formatPageFacts = (pages: readonly Facts[]): string =>
  formatReport(
    pages.map((value, i) => ({
      name: `Page ${i + 1}`,
      outcome: { status: 'ok', value },
    })),
  );
