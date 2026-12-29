/**
 * Keeps the numbers of the phone test in this tab, so that they survive a
 * reload or a crash. Pictures are not kept.
 */
import type {
  CameraFacts,
  EnduranceRound,
  FrameFacts,
  LoggedDiagnostic,
  StepReport,
} from '../lib/phone-test-report';

/** With the version of the format, so that no old visit is read wrongly. */
const KEY = 'stillscan-phone-test-1';

export interface TestState {
  /** By `Date.now()`, because it goes on after a reload. */
  readonly startedAt: number;
  /** When the last step was over. */
  readonly finishedAt?: number;
  /** Which step is next. After the last one comes the file. */
  readonly position: number;
  /** The camera is open. */
  readonly isRunning: boolean;
  /** The browser said that the page was going away. After a crash it has not. */
  readonly hasLeft: boolean;
  readonly steps: readonly StepReport[];
  readonly diagnostics: readonly LoggedDiagnostic[];
  readonly camera?: CameraFacts;
  readonly frame?: FrameFacts;
  /** The rounds of the long test, the running one last. */
  readonly endurance?: readonly EnduranceRound[];
  readonly typedModel: string;
  readonly remarks: string;
}

export const loadState = (): TestState | undefined => {
  try {
    const stored = sessionStorage.getItem(KEY);
    return stored ? (JSON.parse(stored) as TestState) : undefined;
  } catch {
    // No storage, or not ours: begin anew.
    return undefined;
  }
};

export const saveState = (state: TestState): void => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Without storage the test works as well. Only a reload loses it.
  }
};

export const clearState = (): void => {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Then there is nothing to remove either.
  }
};
