/// <reference types="@stillscan/runtime/inline-worker" />
import {
  distance,
  quadIoU,
  quadToPoints,
  type ModelDefinition,
} from '@stillscan/core';
import { startWorker } from '@stillscan/runtime';
import wasmFile from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import type { TestOperations } from './detection.worker.testing';
import source from './detection.worker.testing.ts?inline-worker';
import { createScene } from './scenes.testing';

/** For a longer run: `VITE_SCENES=400 pnpm nx test-browser detection`. */
const SCENES = Number(import.meta.env['VITE_SCENES'] ?? 48);
const EMPTY_SCENES = Math.ceil(SCENES / 3);

/**
 * The model package sits on top of the SDK, so this library must not import
 * it. The test only fetches it from the dev server, like an app would.
 */
const loadDefinition = async (): Promise<ModelDefinition> => {
  const url = new URL('../../model-docaligner/src/index.ts', import.meta.url)
    .href;
  const { docaligner } = (await import(/* @vite-ignore */ url)) as {
    readonly docaligner: () => ModelDefinition;
  };
  return docaligner();
};

const median = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

it(
  'finds the page in simulated scenes with the DocAligner model',
  async () => {
    const worker = await startWorker<TestOperations>({ source });
    if (!worker.success) {
      throw new Error(worker.error.detail);
    }
    const client = worker.value;
    const wasmUrl = new URL(wasmFile, location.href).href;
    const model = await loadDefinition();
    expect(await client.call('load', { model, wasmUrl })).toMatchObject({
      success: true,
    });

    const results = [];
    for (let seed = 0; seed < SCENES + EMPTY_SCENES; seed++) {
      const { frame, truth, surface } = createScene(seed, seed < SCENES);
      const result = await client.call('detect', { frame });
      if (!result.success) {
        throw new Error(result.error.detail);
      }
      const quad = result.value.found ? result.value.quad : undefined;
      results.push({ seed, surface, truth, quad });
    }
    // Neither ONNX Runtime nor the model may ask anybody else, such as a CDN.
    const requests = await client.call('requests', {});
    expect(requests.success && [...requests.value].sort()).toEqual(
      [model.url, wasmUrl].sort(),
    );
    client.close();

    const pages = results.flatMap(({ seed, surface, truth, quad }) =>
      truth
        ? [
            {
              seed,
              surface,
              iou: quad ? quadIoU(quad, truth) : 0,
              error: quad
                ? Math.max(
                    ...quadToPoints(quad).map((p, i) =>
                      distance(p, quadToPoints(truth)[i]),
                    ),
                  )
                : Infinity,
            },
          ]
        : [],
    );
    const wrong = pages.filter(({ iou }) => iou <= 0.9);
    const falseFinds = results.filter(({ truth, quad }) => !truth && quad);
    console.log(
      [
        `IoU above 0.9: ${pages.length - wrong.length} of ${pages.length}`,
        `median IoU: ${median(pages.map(({ iou }) => iou)).toFixed(4)}`,
        `median of the worst corner: ${median(pages.map(({ error }) => error)).toFixed(2)} of 640 pixels`,
        `false finds: ${falseFinds.length} of ${EMPTY_SCENES}`,
        ...wrong.map(
          ({ seed, surface, iou }) =>
            `scene ${seed} on ${surface}: IoU ${iou.toFixed(2)}`,
        ),
      ].join('\n'),
    );
    expect(wrong.length / pages.length).toBeLessThanOrEqual(0.1);
    expect(median(pages.map(({ iou }) => iou))).toBeGreaterThan(0.97);
    expect(falseFinds.length / EMPTY_SCENES).toBeLessThanOrEqual(0.1);
  },
  // CI machines take several times as long as a desktop.
  Math.max(60_000, SCENES * 6000),
);
