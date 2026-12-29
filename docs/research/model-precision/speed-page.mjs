/** Runs inside the browser: times loading and running of the variants in turns. */
import * as ort from 'onnxruntime-web/wasm';

const bytes = async (url) =>
  new Uint8Array(await (await fetch(url)).arrayBuffer());

/** Another order each round, so that no variant always follows the same one. */
const shuffled = (list) =>
  list
    .map((item) => [Math.random(), item])
    .sort(([a], [b]) => a - b)
    .map(([, item]) => item);

window.measure = async (names, rounds, loads) => {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await bytes('/ort-wasm-simd-threaded.wasm');
  const files = {};
  for (const name of names) files[name] = await bytes(`/models/${name}.onnx`);
  const create = (name) =>
    ort.InferenceSession.create(files[name], {
      executionProviders: ['wasm'],
      logSeverityLevel: 3,
    });
  const image = new Float32Array(await (await fetch('/scene')).arrayBuffer());
  const input = new ort.Tensor(
    'float32',
    image.slice(0, 3 * 256 * 256),
    [1, 3, 256, 256],
  );
  await (await create(names[0])).release();
  const times = Object.fromEntries(
    names.map((name) => [name, { run: [], load: [] }]),
  );
  const clocked = async (list, action) => {
    const start = performance.now();
    const result = await action();
    list?.push(performance.now() - start);
    return result;
  };
  for (let i = -1; i < loads; i++)
    for (const name of shuffled(names)) {
      const session = await clocked(i < 0 ? undefined : times[name].load, () =>
        create(name),
      );
      await session.release();
    }
  const sessions = {};
  for (const name of names) sessions[name] = await create(name);
  for (let i = -5; i < rounds; i++)
    for (const name of shuffled(names)) {
      const outputs = await clocked(i < 0 ? undefined : times[name].run, () =>
        sessions[name].run({ image: input }),
      );
      Object.values(outputs).forEach((output) => output.dispose());
    }
  return times;
};
