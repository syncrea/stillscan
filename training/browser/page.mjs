/** Runs inside the browser. `run.mjs` bundles and starts it. */
import { createFrame, quadIoU } from '@stillscan/core';
import { createDetector } from '@stillscan/detection/worker';
import { docaligner } from '@stillscan/model-docaligner-source';
import { createScene } from '@stillscan/detection-scenes';
import * as ort from 'onnxruntime-web/wasm';
import { decode } from './decode.mjs';
import { pageDetector } from './model-definition.mjs';

const SIDE = 256;
const signal = new AbortController().signal;
const bytes = async (url) =>
  new Uint8Array(await (await fetch(url)).arrayBuffer());
const median = (values) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** RGBA to the model's numbers, as the definition says. */
const toInput = (rgba) => {
  const values = new Float32Array(3 * SIDE * SIDE);
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < SIDE * SIDE; i++)
      values[c * SIDE * SIDE + i] = rgba[i * 4 + c] / 255;
  return new ort.Tensor('float32', values, [1, 3, SIDE, SIDE]);
};

const corners = (quad) =>
  [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft].map(
    ({ x, y }) => [x / SIDE, y / SIDE],
  );

window.run = async (count, rounds) => {
  // The SDK's own loader and decoder first; it also starts the runtime on one thread.
  const results = {};
  const pictures = await bytes('/cases.bin');
  const picture = (i) =>
    pictures.slice(i * SIDE * SIDE * 4, (i + 1) * SIDE * SIDE * 4);
  const wasmUrl = new URL('/ort-wasm-simd-threaded.wasm', location.href).href;
  const absolute = (path) => new URL(path, location.href).href;
  for (const file of ['ours-fp16', 'ours-fp32']) {
    const loaded = await createDetector({
      model: pageDetector(absolute(`/${file}.onnx`)),
      wasmUrl,
    });
    if (!loaded.success) throw new Error(loaded.error.detail);
    const session = await ort.InferenceSession.create(
      await bytes(`/${file}.onnx`),
      {
        executionProviders: ['wasm'],
      },
    );
    results[file] = [];
    for (let i = 0; i < count; i++) {
      const rgba = picture(i);
      const { heatmaps, page } = await session.run({ image: toInput(rgba) });
      const frame = createFrame({
        type: 'pixels',
        pixels: {
          format: 'rgba8',
          width: SIDE,
          height: SIDE,
          data: new Uint8ClampedArray(rgba.buffer),
        },
      });
      const detection = await loaded.value.detect({ frame }, { signal });
      frame.close();
      if (!detection.success) throw new Error(detection.error.detail);
      results[file].push({
        page: page.data[0],
        reference: decode(heatmaps.data, 128, page.data[0]) ?? null,
        sdk: detection.value.found ? corners(detection.value.quad) : null,
      });
      heatmaps.dispose();
      page.dispose();
    }
    await session.release();
    await loaded.value.dispose();
  }
  // Timing: the models take turns, so a busy moment hits all of them.
  const sessions = {};
  for (const file of ['ours-fp16', 'ours-fp32', 'docaligner-fp16'])
    sessions[file] = await ort.InferenceSession.create(
      await bytes(`/${file}.onnx`),
      {
        executionProviders: ['wasm'],
      },
    );
  const input = toInput(picture(0));
  const times = Object.fromEntries(
    Object.keys(sessions).map((file) => [file, []]),
  );
  for (let round = -5; round < rounds; round++)
    for (const [file, session] of Object.entries(sessions)) {
      const start = performance.now();
      const outputs = await session.run({ [session.inputNames[0]]: input });
      if (round >= 0) times[file].push(performance.now() - start);
      Object.values(outputs).forEach((output) => output.dispose());
    }
  return {
    results,
    milliseconds: Object.fromEntries(
      Object.entries(times).map(([file, values]) => [
        file,
        { median: median(values), fastest: Math.min(...values) },
      ]),
    ),
    threads: ort.env.wasm.numThreads,
    browser: navigator.userAgent,
  };
};

/**
 * Both models on the scenes the SDK's own tests use. Another renderer drew
 * them than our training data, so neither model has seen their like.
 */
window.simulated = async (pages, empties) => {
  const wasmUrl = new URL('/ort-wasm-simd-threaded.wasm', location.href).href;
  const url = (path) => new URL(path, location.href).href;
  const answer = {};
  for (const [name, model] of [
    ['ours', pageDetector(url('/ours-fp16.onnx'))],
    ['docaligner', docaligner({ url: url('/docaligner-fp16.onnx') })],
  ]) {
    const loaded = await createDetector({ model, wasmUrl });
    if (!loaded.success) throw new Error(loaded.error.detail);
    const rows = [];
    for (let seed = 0; seed < pages + empties; seed++) {
      const { frame, truth, surface } = createScene(seed, seed < pages);
      const result = await loaded.value.detect({ frame }, { signal });
      frame.close();
      if (!result.success) throw new Error(result.error.detail);
      const quad = result.value.found ? result.value.quad : undefined;
      rows.push({
        surface,
        page: Boolean(truth),
        found: Boolean(quad),
        iou: quad && truth ? quadIoU(quad, truth) : 0,
      });
    }
    await loaded.value.dispose();
    const share = (list, test) => list.filter(test).length / list.length;
    const withPage = rows.filter(({ page }) => page);
    answer[name] = {
      pages: withPage.length,
      good: share(withPage, ({ iou }) => iou > 0.9),
      medianIou: median(withPage.map(({ iou }) => iou)),
      goodBySurface: Object.fromEntries(
        [...new Set(withPage.map(({ surface }) => surface))].map((surface) => [
          surface,
          share(
            withPage.filter((row) => row.surface === surface),
            ({ iou }) => iou > 0.9,
          ),
        ]),
      ),
      empties: rows.length - withPage.length,
      falseAlarms: share(
        rows.filter(({ page }) => !page),
        ({ found }) => found,
      ),
    };
  }
  return answer;
};
