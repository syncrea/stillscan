/// <reference types="@stillscan/runtime/inline-worker" />
/// <reference types="vite/client" />
import type { Frame, Result } from '@stillscan/core';
import { createGraphics } from '@stillscan/graphics';
import { startWorker, type WorkerClient } from '@stillscan/runtime';
import wasmPath from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import {
  collectBurst,
  describeCamera,
  measureCopies,
  measureFrameRate,
  openCamera,
  pageCrop,
} from './camera';
import type { LabOperations } from './lab.worker';
import source from './lab.worker.ts?inline-worker';
import { formatReport, type Outcome, type ReportEntry } from './report';
import {
  describeScaling,
  RESOLUTION_NAMES,
  toResolution,
  type Resolution,
} from './resolution';

const element = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id);
  if (!found) {
    throw new Error(`#${id} is missing`);
  }
  return found as T;
};

const video = element<HTMLVideoElement>('video');
const startButton = element<HTMLButtonElement>('start');
const copyButton = element<HTMLButtonElement>('copy');
const cameraSelect = element<HTMLSelectElement>('camera');
const resolutionSelect = element<HTMLSelectElement>('resolution');
const status = element('status');
const output = element<HTMLTextAreaElement>('output');

/** Lets a step say that it cannot run here, which is not a failure. */
class Skip extends Error {}

const unwrap = <T>(result: Result<T>): T => {
  if (!result.success) {
    const { code, detail } = result.error;
    throw new Error(detail ? `${code}: ${detail}` : code);
  }
  return result.value;
};

const describeDevice = (): unknown => {
  const { hardwareConcurrency, userAgent } = navigator;
  // Chrome only, and coarse on purpose.
  const { deviceMemory } = navigator as { readonly deviceMemory?: number };
  return {
    userAgent,
    cores: hardwareConcurrency,
    memoryGigabytes: deviceMemory ?? 'not available',
    screen: `${screen.width} x ${screen.height} at ${devicePixelRatio}`,
    isCrossOriginIsolated: crossOriginIsolated,
  };
};

/** JavaScript heap only. Bitmaps live elsewhere, so this mostly shows that they do not count here. */
const heapMegabytes = (): number | string => {
  const { memory } = performance as {
    readonly memory?: { readonly usedJSHeapSize: number };
  };
  return memory ? Math.round(memory.usedJSHeapSize / 1e6) : 'not available';
};

const fillCameraList = async (stream: MediaStream): Promise<void> => {
  const current = stream.getVideoTracks()[0].getSettings().deviceId;
  const devices = await navigator.mediaDevices.enumerateDevices();
  cameraSelect.replaceChildren(
    ...devices
      .filter(({ kind }) => kind === 'videoinput')
      .map(({ deviceId, label }, i) => {
        const isCurrent = deviceId === current;
        return new Option(
          label || `Camera ${i + 1}`,
          deviceId,
          isCurrent,
          isCurrent,
        );
      }),
  );
};

const send = async (report: unknown): Promise<string> => {
  try {
    const response = await fetch('/api/results', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(report),
    });
    return response.ok
      ? `Saved on the computer as ${await response.text()}.`
      : `Saving failed (HTTP ${response.status}). Use the copy button.`;
  } catch (error) {
    return `Saving failed (${String(error)}). Use the copy button.`;
  }
};

const runLab = async (
  deviceId: string | undefined,
  resolution: Resolution,
): Promise<void> => {
  const entries: ReportEntry[] = [];
  let granted: string | undefined;
  let client: WorkerClient<LabOperations> | undefined;
  let stream: MediaStream | undefined;
  let cropped: readonly Frame[] = [];

  let scaling: string | undefined;
  /** Puts what tells runs apart at the top. */
  const withSummary = (): readonly ReportEntry[] => [
    {
      name: 'Resolution',
      outcome: {
        status: 'ok',
        value: {
          requested: RESOLUTION_NAMES[resolution],
          granted: granted ?? 'nothing',
          scaling: scaling ?? 'not known',
        },
      },
    },
    ...entries,
  ];

  const step = async (
    name: string,
    run: () => Promise<unknown>,
  ): Promise<void> => {
    status.textContent = `Measuring: ${name} ...`;
    let outcome: Outcome;
    try {
      outcome = { status: 'ok', value: await run() };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      outcome = {
        status: error instanceof Skip ? 'skipped' : 'failed',
        reason,
      };
    }
    entries.push({ name, outcome });
    output.value = formatReport(withSummary());
  };

  const inWorker = (): WorkerClient<LabOperations> => {
    if (!client) {
      throw new Skip('the worker did not start');
    }
    return client;
  };
  const withCamera = (): MediaStream => {
    if (!stream) {
      throw new Skip('no camera');
    }
    return stream;
  };
  const withBurst = (): readonly Frame[] => {
    if (cropped.length === 0) {
      throw new Skip('no burst was collected');
    }
    return cropped;
  };

  try {
    await step('Device', async () => describeDevice());
    await step('Camera', async () => {
      if (!('mediaDevices' in navigator)) {
        throw new Error(
          'no camera access: the page has to be opened over https',
        );
      }
      stream = await openCamera(video, deviceId, resolution);
      granted = `${video.videoWidth}x${video.videoHeight}`;
      // Not in TypeScript's DOM types.
      const settings = stream.getVideoTracks()[0].getSettings() as {
        readonly resizeMode?: string;
      };
      scaling = describeScaling(settings.resizeMode);
      await fillCameraList(stream);
      return describeCamera(stream, video);
    });
    await step('Frame rate over 3 s', async () => {
      withCamera();
      return measureFrameRate(video);
    });
    await step('Time to copy one frame', async () => {
      withCamera();
      return measureCopies(video);
    });
    await step('Burst of 15, full frames', async () => {
      withCamera();
      const before = heapMegabytes();
      const { frames, report } = await collectBurst(video, 15);
      const after = heapMegabytes();
      frames.forEach((frame) => frame.close());
      return { ...(report as object), heapBefore: before, heapAfter: after };
    });
    await step('Burst of 15, cropped to 80 %', async () => {
      withCamera();
      const { frames, report } = await collectBurst(video, 15, pageCrop(video));
      cropped = frames;
      return report;
    });
    // The camera is not needed any more; free its memory and the phone's heat budget.
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;

    await step('Worker', async () => {
      const start = performance.now();
      client = unwrap(await startWorker<LabOperations>({ source }));
      return `started in ${Math.round(performance.now() - start)} ms`;
    });
    await step('WebGL2 in the worker', async () =>
      unwrap(await inWorker().call('graphics', undefined as never)),
    );
    await step('WebGL2 on the page', async () => {
      const graphics = unwrap(createGraphics());
      const { capabilities } = graphics;
      graphics.dispose();
      return capabilities;
    });
    await step('Sharpness score of one frame', async () =>
      unwrap(
        await inWorker().call(
          'sharpness',
          { frame: withBurst()[0] },
          { keepFrames: true },
        ),
      ),
    );
    await step('Warp and merge 10 frames', async () =>
      unwrap(
        await inWorker().call('merge', { frames: withBurst().slice(0, 10) }),
      ),
    );
    cropped.forEach((frame) => frame.close());

    const response = await fetch('/api/models').catch(() => undefined);
    const models = response?.ok ? ((await response.json()) as string[]) : [];
    if (models.length === 0) {
      await step('Detection model', async () => {
        throw new Skip('no .onnx file in apps/lab/models (see the README)');
      });
    }
    for (const model of models) {
      await step(`Detection model ${model}, WASM, one thread`, async () =>
        unwrap(
          await inWorker().call('model', {
            modelUrl: new URL(
              `/models/${encodeURIComponent(model)}`,
              location.href,
            ).href,
            wasmUrl: new URL(wasmPath, location.href).href,
          }),
        ),
      );
    }
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
    cropped.forEach((frame) => frame.close());
    client?.close();
  }
  status.textContent = 'Done. Saving ...';
  status.textContent = `Done. ${await send({ resolution, granted, entries: withSummary(), text: output.value })}`;
};

startButton.addEventListener('click', async () => {
  startButton.disabled = true;
  try {
    await runLab(
      cameraSelect.value || undefined,
      toResolution(resolutionSelect.value),
    );
  } catch (error) {
    status.textContent = `Stopped: ${String(error)}`;
  } finally {
    startButton.disabled = false;
    startButton.textContent = 'Measure again';
  }
});

copyButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(output.value);
    status.textContent = 'Copied.';
  } catch {
    // Some browsers refuse on a page with a self-signed certificate.
    output.select();
    status.textContent =
      'Copying was refused. The text is selected; copy it by hand.';
  }
});
