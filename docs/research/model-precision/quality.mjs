/**
 * Runs variants on all pictures in the WASM file the SDK ships, on one
 * thread, and reads the corners with the SDK's own code.
 *
 *     node docs/research/model-precision/quality.mjs <work folder> [variant ...]
 */
import { fork } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { onnxRuntime, startServer } from './server.mjs';

const PROCESSES = 6;
const work = resolve(process.argv[2]);

const judge = async (variant, { decodeHeatmaps, refineQuad }, scenes) => {
  const ort = await import(
    pathToFileURL(join(onnxRuntime, 'ort.wasm.min.mjs')).href
  );
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await readFile(
    join(onnxRuntime, 'ort-wasm-simd-threaded.wasm'),
  );
  const session = await ort.InferenceSession.create(
    await readFile(join(work, 'models', `${variant}.onnx`)),
    { executionProviders: ['wasm'], logSeverityLevel: 3 },
  );
  const rows = [];
  for (const { seed, width, height, by } of scenes) {
    const file = await readFile(join(work, 'scenes', `${seed}.bin`));
    const bytes = new Uint8Array(file).buffer;
    const image = new Float32Array(bytes, 0, 3 * 256 * 256);
    const data = new Uint8ClampedArray(bytes, image.byteLength);
    const { heatmaps, page } = await session.run({
      image: new ort.Tensor('float32', image, [1, 3, 256, 256]),
    });
    const found = decodeHeatmaps(
      { data: heatmaps.data, width: 128, height: 128 },
      {
        threshold: 0.3,
        frame: { width: width + 2 * by, height: height + 2 * by },
        input: { width: 256, height: 256, resize: 'stretch' },
        presence: { value: page.data[0], threshold: 0.5 },
      },
    );
    const list = (quad) =>
      ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'].map((corner) => [
        quad[corner].x,
        quad[corner].y,
      ]);
    const row = { seed, page: page.data[0] };
    if (found.found) {
      row.corners = list(found.quad).map(([x, y]) => [x - by, y - by]);
      const [topLeft, topRight, bottomRight, bottomLeft] = row.corners.map(
        ([x, y]) => ({ x, y }),
      );
      row.refined = list(
        refineQuad(
          { format: 'rgba8', width, height, data },
          { topLeft, topRight, bottomRight, bottomLeft },
        ),
      );
    }
    rows.push(row);
    heatmaps.dispose();
    page.dispose();
  }
  await writeFile(
    join(work, 'answers', `${variant}.json`),
    JSON.stringify(rows),
  );
};

if (process.send) {
  const server = await startServer(work);
  const { decodeHeatmaps } = await server.ssrLoadModule(
    '@repo/detection/src/decode.ts',
  );
  const { refineQuad } = await server.ssrLoadModule(
    '@repo/detection/src/refine.ts',
  );
  const scenes = JSON.parse(await readFile(join(work, 'scenes.json'), 'utf8'));
  await judge(process.argv[3], { decodeHeatmaps, refineQuad }, scenes);
  process.exit(0);
}

await mkdir(join(work, 'answers'), { recursive: true });
const asked = process.argv.slice(3);
const variants = asked.length
  ? asked
  : (await readdir(join(work, 'models'))).map((name) => name.slice(0, -5));
await Promise.all(
  Array.from({ length: PROCESSES }, async () => {
    while (variants.length) {
      const variant = variants.shift();
      const code = await new Promise((done) =>
        fork(import.meta.filename, [work, variant]).on('exit', done),
      );
      console.log(variant, code === 0 ? 'done' : `failed (${code})`);
    }
  }),
);
