/**
 * Times the variants in ONNX Runtime Web (WASM, one thread) in headless
 * Chromium or WebKit, in turns.
 *
 *     node docs/research/model-precision/speed.mjs <work folder> <chromium|webkit> <rounds> <variant ...>
 */
import { readFile, writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, onnxRuntime, startServer, webkit } from './server.mjs';

const work = resolve(process.argv[2]);
const kind = process.argv[3];
const rounds = Number(process.argv[4]);
const names = process.argv.slice(5);
const scenes = JSON.parse(await readFile(join(work, 'scenes.json'), 'utf8'));
const wasm = 'ort-wasm-simd-threaded.wasm';
const server = await startServer(work, {
  [`/${wasm}`]: join(onnxRuntime, wasm),
  '/scene': join(work, 'scenes', `${scenes[0].seed}.bin`),
  ...Object.fromEntries(
    names.map((name) => [
      `/models/${name}.onnx`,
      join(work, 'models', `${name}.onnx`),
    ]),
  ),
});
const before = loadavg()[0];
const browser = await { chromium, webkit }[kind].launch();
const page = await browser.newPage();
page.on('pageerror', (error) => console.error(error));
await page.goto(`${server.resolvedUrls.local[0]}empty`);
await page.addScriptTag({ type: 'module', url: '/speed-page.mjs' });
await page.waitForFunction(() => window.measure);
const times = await page.evaluate(
  ([list, n]) => window.measure(list, n, 20),
  [names, rounds],
);
const version = browser.version();
await browser.close();
await server.close();

const at = (values, share) =>
  [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * share)];
const describe = (values) => ({
  median: at(values, 0.5),
  p5: at(values, 0.05),
  p95: at(values, 0.95),
});
const result = Object.fromEntries(
  names.map((name) => [
    name,
    { run: describe(times[name].run), load: describe(times[name].load) },
  ]),
);
await writeFile(
  join(work, `speed-${kind}.json`),
  JSON.stringify({ version, rounds, load: [before, loadavg()[0]], result }),
);
console.log(`${kind} ${version}, ${rounds} rounds, load ${before.toFixed(1)}`);
for (const [name, { run, load }] of Object.entries(result))
  console.log(
    name.padEnd(24),
    ...[run, load].flatMap((t) => [
      t.median.toFixed(1),
      `(${t.p5.toFixed(1)} to ${t.p95.toFixed(1)})`,
    ]),
  );
