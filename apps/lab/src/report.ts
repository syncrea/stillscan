/** Middle and extremes of repeated timings, in milliseconds. */
export interface Timing {
  readonly runs: number;
  readonly median: number;
  readonly min: number;
  readonly max: number;
}

const round = (value: number): number => Math.round(value * 10) / 10;

export const summarize = (times: readonly number[]): Timing => {
  if (times.length === 0) {
    throw new Error('no timings');
  }
  const sorted = [...times].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  const median =
    (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
  return {
    runs: sorted.length,
    median: round(median),
    min: round(sorted[0]),
    max: round(sorted[sorted.length - 1]),
  };
};

/** Frames per second and the longest gap from the media times (seconds) of consecutive frames. */
export const frameRate = (
  mediaTimes: readonly number[],
): { readonly fps: number; readonly longestGapMs: number } => {
  const gaps = mediaTimes.slice(1).map((time, i) => time - mediaTimes[i]);
  const span = gaps.reduce((sum, gap) => sum + gap, 0);
  return span > 0
    ? {
        fps: round(gaps.length / span),
        longestGapMs: round(Math.max(...gaps) * 1000),
      }
    : { fps: 0, longestGapMs: 0 };
};

/** How a measurement ended. A failure is a result too: it says what the phone cannot do. */
export type Outcome =
  | { readonly status: 'ok'; readonly value: unknown }
  | { readonly status: 'failed'; readonly reason: string }
  | { readonly status: 'skipped'; readonly reason: string };

export interface ReportEntry {
  readonly name: string;
  readonly outcome: Outcome;
}

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isTiming = (value: unknown): value is Timing =>
  isPlain(value) && 'median' in value && 'runs' in value;

const toLines = (value: unknown, indent: string): readonly string[] => {
  if (isTiming(value)) {
    return [
      `${indent}${value.median} ms (${value.min} to ${value.max}, ${value.runs} runs)`,
    ];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) =>
      isPlain(item)
        ? toLines(item, `${indent}  `).map((line, i) =>
            i === 0 ? line.replace(`${indent}  `, `${indent}- `) : line,
          )
        : [`${indent}- ${String(item)}`],
    );
  }
  if (isPlain(value)) {
    return Object.entries(value).flatMap(([key, item]) => {
      if (isTiming(item)) {
        return [`${indent}${key}: ${toLines(item, '')[0]}`];
      }
      return typeof item === 'object' && item !== null
        ? [`${indent}${key}:`, ...toLines(item, `${indent}  `)]
        : [`${indent}${key}: ${String(item)}`];
    });
  }
  return [`${indent}${String(value)}`];
};

/** The report as text that can be read on a phone and pasted anywhere. */
export const formatReport = (entries: readonly ReportEntry[]): string =>
  entries
    .map(({ name, outcome }) =>
      outcome.status === 'ok'
        ? [`## ${name}`, ...toLines(outcome.value, '')].join('\n')
        : `## ${name}\n${outcome.status.toUpperCase()}: ${outcome.reason}`,
    )
    .join('\n\n');
