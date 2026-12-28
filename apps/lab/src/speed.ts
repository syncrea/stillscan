/// <reference types="@stillscan/runtime/inline-worker" />
/// <reference types="vite/client" />
/** Finds out where the time of a capture goes on this phone. One tap, less than a minute, numbers only. */
import {
  createFrame,
  type Frame,
  type Rect,
  type Result,
} from '@stillscan/core';
import { resolveModelUrl } from '@stillscan/detection';
import { startWorker, type WorkerClient } from '@stillscan/runtime';
import { docaligner } from '@syncrea/stillscan-model-docaligner';
import wasmPath from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { describeCamera, openCamera, pageCrop } from './camera';
import {
  copyText,
  describeDevice,
  element,
  heapMegabytes,
  sendReport,
} from './page';
import {
  formatReport,
  summarize,
  type Outcome,
  type ReportEntry,
} from './report';
import { runMergeTest } from './merge-test';
import { describeDownload, formatScanReport } from './scan-report';
import {
  SHRINK_WAYS,
  STRIP_WAYS,
  type ShrinkWay,
  type StripWay,
  type WayReport,
} from './speed-ways';
import type { SpeedOperations, WorkTimes } from './speed.worker';
import source from './speed.worker.ts?inline-worker';

type Client = WorkerClient<SpeedOperations>;

/** After this long the rest is skipped, so that nobody has to hold a phone for minutes. */
const TIME_LIMIT = 52_000;
/** Each way gets this many frames, or as many as fit into the time. The first is left out: it sets things up. */
const FRAMES = 7;
const TIME_PER_WAY = 1800;
const MERGES = 5;

const video = element<HTMLVideoElement>('video');
const startButton = element<HTMLButtonElement>('start');
const mergeButton = element<HTMLButtonElement>('merge');
const copyButton = element<HTMLButtonElement>('copy');
const status = element('status');
const output = element<HTMLTextAreaElement>('output');

const unwrap = <T>(result: Result<T>): T => {
  if (!result.success) {
    const { code, detail } = result.error;
    throw new Error(detail ? `${code}: ${detail}` : code);
  }
  return result.value;
};

/** The next picture of the camera. Always a new one: a browser may remember what it did with an old one. */
const nextFrame = (): Promise<Frame> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('the camera delivered no frame for 5 s')),
      5000,
    );
    video.requestVideoFrameCallback(() => {
      clearTimeout(timer);
      resolve(
        createFrame({ type: 'video-frame', videoFrame: new VideoFrame(video) }),
      );
    });
  });

/** Runs something on new frames until there are enough numbers. */
const repeat = async <T>(
  run: (frame: Frame) => Promise<T>,
  count = FRAMES,
): Promise<readonly T[]> => {
  const end = performance.now() + TIME_PER_WAY;
  const results: T[] = [];
  while (
    results.length < count &&
    (results.length < 2 || performance.now() < end)
  ) {
    results.push(await run(await nextFrame()));
  }
  return results.slice(1);
};

const describeWay = (reports: readonly WayReport[]): unknown => ({
  time: summarize(reports.map(({ milliseconds }) => milliseconds)),
  brightness: Math.round(
    reports.reduce((sum, { brightness }) => sum + brightness, 0) /
      reports.length,
  ),
});

const middle = (values: readonly number[]): string =>
  `${summarize(values).median} ms`;

/** Shaders, upload, passes, readback, and the rest, which is JavaScript and waiting. */
const describeWork = (times: readonly WorkTimes[]): unknown => ({
  total: summarize(times.map(({ total }) => total)),
  shaders: middle(times.map(({ shaders }) => shaders)),
  upload: middle(times.map(({ upload }) => upload)),
  passes: middle(times.map(({ passes }) => passes)),
  readback: middle(times.map(({ readback }) => readback)),
  rest: middle(
    times.map(
      ({ total, shaders, upload, passes, readback }) =>
        total - shaders - upload - passes - readback,
    ),
  ),
});

/** Keeps a worker busy with one thing after the other while something else is measured. */
const alongside = async <T>(
  busy: () => Promise<unknown>,
  measure: () => Promise<T>,
): Promise<T> => {
  let isOver = false;
  const loop = (async (): Promise<void> => {
    while (!isOver) {
      await busy();
    }
  })();
  try {
    return await measure();
  } finally {
    isOver = true;
    await loop;
  }
};

const measureAll = async (): Promise<void> => {
  const begin = performance.now();
  const entries: ReportEntry[] = [];
  let granted: string | undefined;
  let stream: MediaStream | undefined;
  let area: Rect = { x: 0, y: 0, width: 1, height: 1 };
  const clients: Client[] = [];

  const step = async (
    name: string,
    run: () => Promise<unknown>,
  ): Promise<boolean> => {
    let outcome: Outcome;
    if (performance.now() - begin > TIME_LIMIT) {
      outcome = { status: 'skipped', reason: 'the time was up' };
    } else {
      status.textContent = `Hold still. Measuring: ${name} ...`;
      try {
        outcome = { status: 'ok', value: await run() };
      } catch (error) {
        outcome = {
          status: 'failed',
          reason: error instanceof Error ? error.message : String(error),
        };
      }
    }
    entries.push({ name, outcome });
    output.value = formatReport(entries);
    return outcome.status === 'ok';
  };

  try {
    await step('Device', async () => describeDevice());
    const hasCamera = await step('Camera', async () => {
      stream = await openCamera(video, undefined, '4x3');
      granted = `${video.videoWidth}x${video.videoHeight}`;
      const crop = pageCrop(video);
      // Even numbers, because the brightness plane can only be cut there.
      area = {
        x: crop.x & ~1,
        y: crop.y & ~1,
        width: crop.width & ~1,
        height: crop.height & ~1,
      };
      return describeCamera(stream, video);
    });
    const hasWorkers = await step('Workers and model', async () => {
      for (let i = 0; i < 2; i++) {
        clients.push(unwrap(await startWorker<SpeedOperations>({ source })));
      }
      const { modelFile, wasmFile, compile, session, firstRun } = unwrap(
        await clients[0].call('load', {
          model: resolveModelUrl(docaligner(), location.href),
          wasmUrl: new URL(wasmPath, location.href).href,
        }),
      );
      return {
        modelFile: describeDownload(modelFile),
        wasmFile: describeDownload(wasmFile),
        compileRuntime: `${Math.round(compile)} ms`,
        createSession: `${Math.round(session)} ms`,
        firstRun: `${Math.round(firstRun)} ms`,
      };
    });
    if (!hasCamera || !hasWorkers) {
      return;
    }
    const [finder, maker] = clients;
    await step('Camera frame', async () => {
      const frame = await nextFrame();
      const { content } = frame;
      const facts =
        content.type === 'video-frame'
          ? {
              format: content.videoFrame.format ?? 'hidden by the browser',
              matrix: content.videoFrame.colorSpace.matrix ?? 'not known',
              isFullRange:
                content.videoFrame.colorSpace.fullRange ?? 'not known',
            }
          : {};
      frame.close();
      return { ...facts, part: `${area.width} x ${area.height}` };
    });

    const detect = async (): Promise<number> =>
      unwrap(await finder.call('detect', {}));
    const stripsWith = (way: StripWay) => (): Promise<unknown> =>
      repeat(async (frame) =>
        unwrap(await maker.call('strips', { way, frame, area })),
      ).then(describeWay);
    const shrinkWith = (way: ShrinkWay) => (): Promise<unknown> =>
      repeat(async (frame) =>
        unwrap(await finder.call('shrink', { way, frame })),
      ).then(describeWay);

    for (const way of Object.keys(STRIP_WAYS) as StripWay[]) {
      await step(`Brightness for the sharpness: ${way}`, stripsWith(way));
    }
    for (const way of Object.keys(SHRINK_WAYS) as ShrinkWay[]) {
      await step(`Small picture for the detection: ${way}`, shrinkWith(way));
    }
    await step('The model alone', async () => {
      const times: number[] = [];
      for (let i = 0; i < 8; i++) {
        times.push(await detect());
      }
      return summarize(times);
    });

    const merges: Awaited<ReturnType<typeof mergeOnce>>[] = [];
    const mergeOnce = async () =>
      unwrap(await maker.call('merge', { frame: await nextFrame(), area }));
    await step('One merge', async () => {
      for (let i = 0; i <= MERGES; i++) {
        merges.push(await mergeOnce());
      }
      const added = merges.filter((merge) => merge.step === 'add');
      const noises = merges.flatMap(({ noise }) => noise ?? []);
      return {
        open: describeWork([merges[0].merge]),
        add: describeWork(added.map(({ merge }) => merge)),
        align: summarize(added.map((merge) => merge.align)),
        copy: summarize(merges.map(({ copy }) => copy)),
        score: summarize(merges.map((merge) => merge.score)),
        aligned: `${added.filter(({ isAligned }) => isAligned).length} of ${added.length}`,
        noiseOfOneFrame:
          noises.length > 0
            ? [...noises].sort((a, b) => a - b)[noises.length >> 1].toFixed(4)
            : 'not measured',
      };
    });
    await step('One read, straightening and look', async () => {
      const done = unwrap(await maker.call('finish', {}));
      return {
        read: describeWork([done.read]),
        rectify: describeWork([done.rectify]),
        enhance: describeWork([done.enhance]),
      };
    });

    await step('The model while the other worker merges', async () =>
      alongside(mergeOnce, async () => {
        const times: number[] = [];
        for (let i = 0; i < 8; i++) {
          times.push(await detect());
        }
        return summarize(times);
      }),
    );
    await step('One merge while the model runs', () =>
      alongside(detect, async () => {
        const during: WorkTimes[] = [];
        for (let i = 0; i < 4; i++) {
          during.push((await mergeOnce()).merge);
        }
        return describeWork(during);
      }),
    );
    for (const way of Object.keys(STRIP_WAYS) as StripWay[]) {
      await step(
        `Brightness for the sharpness while the model runs: ${way}`,
        () => alongside(detect, stripsWith(way)),
      );
    }
    await step('Memory and time', async () => ({
      heapMegabytes: heapMegabytes(),
      wholeRun: `${Math.round(performance.now() - begin)} ms`,
    }));
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    clients.forEach((client) => client.close());
    status.textContent = 'Saving ...';
    status.textContent = `Done, you can put the phone down. ${await sendReport({
      page: 'speed',
      resolution: '4x3',
      granted,
      entries,
      text: output.value,
    })}`;
  }
};

const testMerging = async (): Promise<void> => {
  const { granted, diagnostics } = await runMergeTest(
    video,
    { model: docaligner() },
    (text) => {
      status.textContent = text;
    },
  );
  const log = {
    device: describeDevice(),
    requested: '4x3',
    errors: [],
    diagnostics,
    ...(granted && { granted }),
  } as const;
  output.value = `Merging was forced: the noise limit was 0.\n\n${formatScanReport(log)}`;
  status.textContent = 'Saving ...';
  status.textContent = `Done, you can put the phone down. ${await sendReport({
    page: 'speed',
    test: 'merging',
    resolution: '4x3',
    granted: granted && `${granted.width}x${granted.height}`,
    text: output.value,
    log,
  })}`;
};

/** Both need the camera, so only one can run. */
const onTap = (button: HTMLButtonElement, run: () => Promise<void>): void =>
  button.addEventListener('click', async () => {
    startButton.disabled = true;
    mergeButton.disabled = true;
    try {
      await run();
    } catch (error) {
      status.textContent = `Stopped: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      startButton.disabled = false;
      mergeButton.disabled = false;
    }
  });
onTap(startButton, measureAll);
onTap(mergeButton, testMerging);

copyButton.addEventListener('click', async () => {
  status.textContent = await copyText(output);
});
