/**
 * Takes many pages in a row, like somebody with a pile of paper. Browsers do
 * not tell how much memory they use, but a phone with too little shows it: it
 * takes the graphics away, or closes the page.
 */
import { createScanner } from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';

import {
  SCANS_PER_ROUND,
  type EnduranceMemory,
  type EnduranceRound,
} from '../lib/phone-test-report';

/** Between two pages, in milliseconds: as fast as somebody turns them. */
const PAUSE = 1500;
/** After a failure. The browser needs a moment to give the graphics back. */
const RECOVERY = 3000;
/** Between the end of the camera and the end of the scanner. */
const SETTLING = 700;
/** How long a page is looked for before the picture is taken anyway. */
const PATIENCE = 5000;

const wait = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export interface EnduranceOptions {
  readonly memory: EnduranceMemory;
  readonly video: HTMLVideoElement;
  readonly signal: AbortSignal;
  /** After every change, so that nothing is lost when the phone closes the page. */
  readonly onChange: (round: EnduranceRound) => void;
}

export const runEndurance = async ({
  memory,
  video,
  signal,
  onChange,
}: EnduranceOptions): Promise<void> => {
  let round: EnduranceRound = {
    memory,
    outcome: 'running',
    scans: [],
    graphicsLost: 0,
    cameraRestarts: 0,
  };
  const update = (changes: Partial<EnduranceRound>): void => {
    round = { ...round, ...changes };
    onChange(round);
  };
  const captures: NonNullable<EnduranceRound['scans'][number]['steps']>[] = [];
  update({});
  const scanner = createScanner({
    model: pageDetector(),
    memory,
    isAutoCaptureEnabled: false,
    onDiagnostic: (diagnostic) => {
      if (diagnostic.type === 'graphics-lost') {
        update({ graphicsLost: round.graphicsLost + 1 });
      } else if (diagnostic.type === 'camera-restarted') {
        update({ cameraRestarts: round.cameraRestarts + 1 });
      } else if (diagnostic.type === 'memory') {
        update({
          pageBytes: diagnostic.pageBytes,
          scans: round.scans.map((scan, i) =>
            i === round.scans.length - 1
              ? { ...scan, pageBytes: diagnostic.pageBytes }
              : scan,
          ),
        });
      } else if (diagnostic.type === 'capture') {
        captures.push(diagnostic.steps);
      } else if (diagnostic.type === 'slow-phone') {
        update({ isSlowPhone: true });
      }
    },
  });
  const isPageInView = async (): Promise<void> => {
    const end = performance.now() + PATIENCE;
    while (
      !signal.aborted &&
      !scanner.snapshot.outline &&
      performance.now() < end
    ) {
      await wait(100);
    }
  };
  try {
    while (!signal.aborted && round.scans.length < SCANS_PER_ROUND) {
      // The first time, and when the phone took the camera away.
      if (scanner.snapshot.status === 'idle') {
        const started = await scanner.start(video);
        if (signal.aborted) {
          break;
        }
        if (!started.success) {
          update({ outcome: 'stopped', error: started.error.code });
          return;
        }
        update({ granted: started.value.size });
      }
      await isPageInView();
      await wait(PAUSE);
      if (signal.aborted) {
        break;
      }
      const start = performance.now();
      const page = await scanner.capture();
      const steps = captures.at(-1);
      const milliseconds = Math.round(performance.now() - start);
      if (signal.aborted) {
        break;
      }
      update({
        scans: [
          ...round.scans,
          page.success
            ? {
                milliseconds,
                isDetected: page.value.isDetected,
                ...(steps && { steps }),
              }
            : { milliseconds, error: page.error.code },
        ],
      });
      // An app shows every page. That takes memory as well.
      await (page.success
        ? scanner.exportPage(page.value.id, { maxLongSide: 1000 })
        : wait(RECOVERY));
    }
    update({ outcome: signal.aborted ? 'stopped' : 'done' });
  } finally {
    // The worker lets go of its last frames, before the next round needs the room.
    scanner.stop();
    await wait(SETTLING);
    scanner.dispose();
  }
};
