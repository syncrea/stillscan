import {
  frameByteSize,
  type CaptureSettings,
  type Frame,
  type FrameScore,
} from '@stillscan/core';

export interface ScoredFrame {
  readonly frame: Frame;
  /** Missing when scoring failed. Such a frame ranks below all others. */
  readonly score?: FrameScore;
}

/** Keeps the sharpest frames of a burst within a limit, and closes all others at once. */
export interface BurstBuffer {
  /** Takes a frame over. It may be closed when this returns, and so may an earlier one. */
  readonly add: (frame: Frame, score?: FrameScore) => void;
  /** Hands all kept frames to the caller, sharpest first. The buffer is empty afterwards. */
  readonly take: () => readonly ScoredFrame[];
  /** Closes all kept frames. */
  readonly close: () => void;
}

/**
 * Makes a buffer. One frame is always kept, even when it alone exceeds the
 * memory limit. While `add` runs, one more frame than allowed is in memory.
 */
export const createBurstBuffer = ({
  strategy,
  maxStacked,
  memoryLimit,
}: Pick<
  CaptureSettings,
  'strategy' | 'maxStacked' | 'memoryLimit'
>): BurstBuffer => {
  const maxKept = strategy === 'sharpest' ? 1 : Math.max(maxStacked, 1);
  let kept: readonly ScoredFrame[] = [];
  const rank = ({ score }: ScoredFrame): number => score?.sharpness ?? -1;
  const take = (): readonly ScoredFrame[] => {
    const taken = kept;
    kept = [];
    return taken;
  };
  return {
    add: (frame, score) => {
      // Sorting is stable: of two equal frames the earlier one stays ahead.
      const ranked = [...kept, { frame, ...(score && { score }) }].sort(
        (a, b) => rank(b) - rank(a),
      );
      let bytes = 0;
      const fitting = ranked.findIndex((entry, index) => {
        bytes += frameByteSize(entry.frame);
        return index > 0 && (index >= maxKept || bytes > memoryLimit);
      });
      const count = fitting === -1 ? ranked.length : fitting;
      kept = ranked.slice(0, count);
      ranked.slice(count).forEach((entry) => entry.frame.close());
    },
    take,
    close: () => take().forEach(({ frame }) => frame.close()),
  };
};
