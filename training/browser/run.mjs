/**
 * Runs an exported model in ONNX Runtime Web (WASM, one thread) in headless
 * Chromium, through the SDK's own detection code, and compares the corners
 * with the Python reference. Needs `pnpm install` at the root.
 *
 *     uv run stillscan-training browser-cases --run runs/full
 *     node browser/run.mjs runs/full [rounds] [fp16 | w8 | w4-w8]
 */
import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const fromRoot = createRequire(join(root, 'package.json'));
const fromDetection = createRequire(
  join(root, 'packages/detection/package.json'),
);
const { chromium } = fromRoot('playwright');
const { createServer } = await import(fromRoot.resolve('vite'));
const onnxRuntime = dirname(fromDetection.resolve('onnxruntime-web/wasm'));

const run = resolve(process.argv[2] ?? 'runs/full');
const rounds = Number(process.argv[3] ?? 100);
const kind = process.argv[4] ?? 'fp16';
const files = {
  '/cases.bin': join(run, 'browser/cases.bin'),
  '/ours.onnx': join(run, `page-detector-256-${kind}.onnx`),
  '/ours-fp32.onnx': join(run, 'page-detector-256-fp32.onnx'),
  '/docaligner-fp16.onnx': join(
    root,
    'packages/model-docaligner/src/lcnet100-256-fp16.onnx',
  ),
  '/ort-wasm-simd-threaded.wasm': join(
    onnxRuntime,
    'ort-wasm-simd-threaded.wasm',
  ),
};
const cases = JSON.parse(
  await readFile(join(run, 'browser/cases.json'), 'utf8'),
);

const server = await createServer({
  root: here,
  configFile: false,
  logLevel: 'error',
  cacheDir: join(run, 'browser/vite'),
  server: {
    host: '127.0.0.1',
    port: 0,
    fs: { allow: [root, dirname(onnxRuntime)] },
  },
  resolve: {
    alias: [
      {
        find: '@stillscan/core',
        replacement: join(root, 'packages/core/src/index.ts'),
      },
      {
        find: '@stillscan/graphics',
        replacement: join(root, 'packages/graphics/src/index.ts'),
      },
      {
        find: '@stillscan/testing',
        replacement: join(root, 'packages/testing/src/index.ts'),
      },
      {
        find: '@stillscan/detection-scenes',
        replacement: join(root, 'packages/detection/src/scenes.testing.ts'),
      },
      {
        find: '@stillscan/model-docaligner-source',
        replacement: join(root, 'packages/model-docaligner/src/index.ts'),
      },
      {
        find: '@stillscan/detection/worker',
        replacement: join(root, 'packages/detection/src/worker.ts'),
      },
      {
        find: 'onnxruntime-web/wasm',
        replacement: join(onnxRuntime, 'ort.wasm.min.mjs'),
      },
    ],
  },
  optimizeDeps: { noDiscovery: true },
  plugins: [
    {
      name: 'serve-test-files',
      configureServer: ({ middlewares }) => {
        middlewares.use((request, response, next) => {
          const path = request.url?.split('?')[0] ?? '';
          if (path === '/start') {
            response.setHeader('content-type', 'text/html');
            response.end(
              '<!doctype html><script type="module" src="/page.mjs"></script>',
            );
          } else if (files[path]) {
            createReadStream(files[path]).pipe(response);
          } else {
            next();
          }
        });
      },
    },
  ],
});
await server.listen();
const origin = server.resolvedUrls.local[0];
const browser = await chromium.launch();
const page = await browser.newPage();
const foreign = [];
page.on('request', (request) => {
  if (!request.url().startsWith(origin) && !request.url().startsWith('blob:'))
    foreign.push(request.url());
});
page.on('pageerror', (error) => console.error(error));
await page.goto(`${origin}start`);
await page.waitForFunction(() => window.run);
const answer = await page.evaluate(
  ([count, n]) => window.run(count, n),
  [cases.length, rounds],
);
const simulated = await page.evaluate(() => window.simulated(400, 134));
await browser.close();
await server.close();

const distance = (a, b) =>
  Math.max(...a.map(([x, y], i) => Math.hypot(x - b[i][0], y - b[i][1]))) * 256;
/** The SDK may start at another corner than the reference. */
const nearest = (a, b) =>
  Math.min(
    ...[0, 1, 2, 3].map((n) => distance([...a.slice(n), ...a.slice(0, n)], b)),
  );
const median = (values) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const compare = (rows, key) => {
  const pairs = rows.map((row, i) => [row[key], cases[i].corners]);
  const both = pairs.filter(([a, b]) => a && b).map(([a, b]) => nearest(a, b));
  const missed = pairs.flatMap(([a, b], i) => (!a && b ? [cases[i].set] : []));
  return {
    foundByBoth: both.length,
    foundByNeither: pairs.filter(([a, b]) => !a && !b).length,
    onlyPython: missed.length,
    onlyPythonBySet: Object.fromEntries(
      [...new Set(missed)].map((set) => [
        set,
        missed.filter((name) => name === set).length,
      ]),
    ),
    onlyBrowser: pairs.filter(([a, b]) => a && !b).length,
    medianShiftPx: both.length ? median(both) : null,
    largestShiftPx: both.length ? Math.max(...both) : null,
  };
};
/** Against the true corners, on complete pages: how each way of decoding does. */
const judge = (found) => {
  const errors = cases.flatMap(({ truth }, i) =>
    truth ? [found[i] ? nearest(found[i], truth) : Infinity] : [],
  );
  return {
    completePages: errors.length,
    worstCornerWithin4Px: errors.filter((error) => error <= 4).length,
    offByMoreThan15Px: errors.filter((error) => error > 15 && error < Infinity)
      .length,
    notFound: errors.filter((error) => error === Infinity).length,
  };
};
const summary = {
  scenes: cases.length,
  ...Object.fromEntries(
    Object.entries(answer.results).map(([file, rows]) => [
      file,
      {
        referenceDecoder: compare(rows, 'reference'),
        sdkDecoder: compare(rows, 'sdk'),
        againstTruth: {
          referenceDecoder: judge(rows.map(({ reference }) => reference)),
          sdkDecoder: judge(rows.map(({ sdk }) => sdk)),
        },
        largestPageDifference: Math.max(
          ...rows.map(({ page: p }, i) => Math.abs(p - cases[i].page)),
        ),
      },
    ]),
  ),
  simulated,
  milliseconds: answer.milliseconds,
  threads: answer.threads,
  browser: answer.browser,
  requestsElsewhere: foreign,
};
await writeFile(
  join(run, 'browser/result.json'),
  JSON.stringify(summary, null, 2),
);
console.log(JSON.stringify(summary, null, 2));
