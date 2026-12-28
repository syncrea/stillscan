import type { ModelDefinition } from '@stillscan/core';
import { canScan, setUpScanner, valueOf, type Bench } from './bench.testing';
import { loadModel } from './model.testing';
import type { ScannerDiagnostic, ScannerOptions } from './options';
import type { ScannerSnapshot } from './scanner';
import { createScene, type Scene } from './simulated-camera.testing';

type CaptureDiagnostic = Extract<
  ScannerDiagnostic,
  { readonly type: 'capture' }
>;

/**
 * What a finished picture may still wait after the shutter, as a share of the
 * time this computer took to collect it. A fixed time would only measure the
 * computer.
 */
const MAX_WAIT_SHARE = 0.5;

/**
 * Milliseconds. A worker's clock is late by as long as the message took that
 * set it: under 1 on a free computer, 6 were seen on a busy one.
 */
const CLOCK_ERROR = 100;

describe.runIf(canScan)('frames from before the shutter', () => {
  let model: ModelDefinition;
  let form: Scene;
  let bench: Bench;
  let snapshots: ScannerSnapshot[];
  /** When each snapshot came. */
  let times: number[];

  beforeAll(async () => {
    model = await loadModel();
    form = createScene({
      document: 'form',
      size: { width: 720, height: 960 },
    });
  });
  afterEach(() => bench.dispose());

  const start = async (options: Partial<ScannerOptions>): Promise<void> => {
    bench = setUpScanner(model, form, {
      camera: { minShortSide: 720 },
      // Half of what a frame has in this light, so that a few are merged.
      capture: { noiseTarget: 0.003 },
      ...options,
    });
    snapshots = [];
    times = [];
    bench.scanner.subscribe((snapshot) => {
      snapshots.push(snapshot);
      times.push(performance.now());
    });
    valueOf(await bench.scanner.start(bench.video));
  };

  const captures = (): readonly CaptureDiagnostic[] =>
    bench.diagnostics.filter(
      (diagnostic): diagnostic is CaptureDiagnostic =>
        diagnostic.type === 'capture',
    );

  /** The picture was good enough at the shutter, and nothing of it was thrown away. */
  const expectNoWait = (capture: CaptureDiagnostic | undefined): void => {
    const shutter = snapshots.reduce(
      (found, { status }, i) =>
        status === 'capturing' && snapshots[i - 1]?.status !== 'capturing'
          ? i
          : found,
      -1,
    );
    const isDone = ({ pictureProgress }: ScannerSnapshot): boolean =>
      pictureProgress === 1;
    // The last stretch before the shutter in which the picture grew from nothing to finished.
    const done = snapshots.findIndex(
      (snapshot, i) =>
        isDone(snapshot) && snapshots.slice(i, shutter).every(isDone),
    );
    const begun = snapshots
      .slice(0, done)
      .map(({ pictureProgress }) => pictureProgress)
      .lastIndexOf(0);
    const collecting = times[done] - times[begun];
    console.log(
      `collecting took ${collecting.toFixed()} ms; ${capture?.trigger}: ${capture?.origin.frameCount} of ${capture?.framesSeen} frames, waited ${capture?.steps.collect.toFixed()} ms, ${capture?.total.toFixed()} ms from the shutter to the page`,
    );
    expect(snapshots[shutter - 1].pictureProgress).toBe(1);
    const during = snapshots
      .slice(shutter)
      .filter(({ status }) => status === 'capturing');
    expect(during.map(({ pictureProgress }) => pictureProgress)).toEqual(
      during.map(() => 1),
    );
    expect(capture?.origin).toMatchObject({
      strategy: 'stacked',
      stopReason: 'target-reached',
    });
    expect(capture?.steps.collect).toBeLessThan(collecting * MAX_WAIT_SHARE);
    // The work is in the timeline, and most of it was done before the shutter.
    const { timeline = [] } = capture ?? {};
    const startsOf = (wanted: string): readonly number[] =>
      timeline.filter(({ step }) => step === wanted).map(({ start }) => start);
    expect(startsOf('score').length).toBeGreaterThanOrEqual(8);
    expect(startsOf('open')[0]).toBeLessThan(0);
    expect(startsOf('merge').length).toBeGreaterThanOrEqual(2);
    expect(startsOf('read')[0]).toBeGreaterThan(-CLOCK_ERROR);
  };

  /** Longer than the stack needs here, so that it is finished first. */
  const slowShutter = { autoCapture: { steadyTime: 6000 } };

  it('are in an automatic capture, also of a retake', async () => {
    await start({ session: slowShutter });
    await bench.until(({ pages }) => pages.length === 1);
    expectNoWait(captures()[0]);

    const [{ id }] = bench.scanner.snapshot.pages;
    bench.scanner.setRetake(id);
    await bench.until(({ pages }) => pages[0].id !== id);
    expectNoWait(captures()[1]);
  }, 90_000);

  it('are in a manual capture, also after a pause', async () => {
    await start({ isAutoCaptureEnabled: false });
    const isFinished = ({ pictureProgress }: ScannerSnapshot): boolean =>
      pictureProgress === 1;
    await bench.until(isFinished);
    // The pause throws the collected frames away; what comes afterwards counts.
    bench.scanner.pause();
    expect(bench.scanner.snapshot.pictureProgress).toBe(0);
    bench.scanner.resume();
    await bench.until(isFinished);
    valueOf(await bench.scanner.capture());
    expectNoWait(captures()[0]);
  }, 90_000);

  it('do not matter right after a pause, when nobody knows where the page is', async () => {
    await start({ isAutoCaptureEnabled: false });
    await bench.until(({ outline }) => outline !== undefined);
    bench.scanner.pause();
    bench.camera.show(createScene({ size: form.size, frameCount: 2 }));
    // Until the video shows it.
    await new Promise((resolve) => setTimeout(resolve, 500));
    bench.scanner.resume();
    const page = valueOf(await bench.scanner.capture());
    expect(page.isDetected).toBe(false);
  }, 90_000);
});
