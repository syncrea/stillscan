/**
 * Tells what ONNX Runtime Web really runs: which operators the shipped WASM
 * file has, and in which types and for how long the variants compute.
 *
 *     node docs/research/model-precision/profile.mjs <work folder> [variant ...]
 */
import fs from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { onnxRuntime } from './server.mjs';

const RUNS = 60;
const work = resolve(process.argv[2]);
// The runtime writes its profile to the standard output instead of returning
// it, so that is caught while a profile is on its way.
const lines = [];
let isCatching = false;
const { writeSync } = fs;
fs.writeSync = (file, text) =>
  isCatching ? lines.push(String(text)) : writeSync(file, text);
const ort = await import(
  pathToFileURL(join(onnxRuntime, 'ort.wasm.min.mjs')).href
);
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmBinary = await readFile(
  join(onnxRuntime, 'ort-wasm-simd-threaded.wasm'),
);
const create = async (path, options) =>
  ort.InferenceSession.create(await readFile(path), {
    logSeverityLevel: 4,
    ...options,
  });

for (const file of await readdir(join(work, 'kernels'))) {
  const answer = await create(join(work, 'kernels', file)).then(
    () => 'yes',
    (error) => error.message.split('\n')[0],
  );
  console.log(file.slice(0, -5).padEnd(28), answer);
}

for (const variant of process.argv.slice(3)) {
  const session = await create(join(work, 'models', `${variant}.onnx`), {
    enableProfiling: true,
  });
  const image = new ort.Tensor(
    'float32',
    new Float32Array(3 * 256 * 256).fill(0.5),
    [1, 3, 256, 256],
  );
  for (let i = 0; i < RUNS; i++) await session.run({ image });
  lines.length = 0;
  isCatching = true;
  session.endProfiling();
  isCatching = false;
  const text = lines.join('');
  const events = JSON.parse(text.slice(text.indexOf('[')));
  const operators = {};
  for (const { name, dur, args } of events) {
    if (!name.endsWith('_kernel_time')) continue;
    const types = args.input_type_shape
      .slice(0, 2)
      .map((input) => Object.keys(input)[0]);
    const key = `${args.op_name} (${types.join(', ')})`;
    (operators[key] ??= []).push(dur);
  }
  console.log(`\n${variant}: nodes and ms per run`);
  const sum = (values) => values.reduce((a, b) => a + b, 0) / RUNS / 1000;
  for (const [key, values] of Object.entries(operators).sort(
    ([, a], [, b]) => sum(b) - sum(a),
  ))
    console.log(
      ` ${key.padEnd(40)} ${String(values.length / RUNS).padStart(3)} ${sum(values).toFixed(2)}`,
    );
}
