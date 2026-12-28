/**
 * Renders public/try/sample-invoice.jpg, the picture that visitors of the
 * try-it page can use instead of their camera: a made-up invoice on a table,
 * from the same simulation that tests the SDK. Runs in headless Chromium,
 * which draws the text. The file is committed; to make it again:
 * `pnpm nx run docs:sample-photo`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';
import { build } from 'vite';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(appRoot, 'public', 'try', 'sample-invoice.jpg');

const [{ output }] = await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    write: false,
    lib: {
      entry: join(
        appRoot,
        '..',
        '..',
        'packages',
        'testing',
        'src',
        'index.ts',
      ),
      formats: ['iife'],
      name: 'simulation',
    },
  },
});

/** Runs in the page. */
const render = async () => {
  const { createBurst, createDocument, drawDocument } = window.simulation;
  const drawn = createDocument('invoice', 4);
  // Without the coloured band along the upper edge. The model takes its lower
  // side for the edge of the page.
  const invoice = { ...drawn, blocks: drawn.blocks.slice(1) };
  const burst = createBurst({
    seed: 4,
    imageSize: { width: 1536, height: 2048 },
    page: { image: drawDocument(invoice, 8), size: invoice.size },
    surface: 'wood',
    frameCount: 1,
    coverage: 0.76,
    tilt: { x: 16, y: -9 },
    turn: 5,
    brightness: 0.8,
    falloff: 0.35,
    tremor: 0.02,
    noise: 0.6,
  });
  const { data, width, height } = burst.render(0);
  const canvas = new OffscreenCanvas(width, height);
  canvas
    .getContext('2d')
    .putImageData(new ImageData(data, width, height), 0, 0);
  const file = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  return {
    bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
    corners: burst.truth[0].quad,
  };
};

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: output[0].code });
  mkdirSync(dirname(target), { recursive: true });
  const { bytes, corners } = await page.evaluate(render);
  writeFileSync(target, Buffer.from(bytes));
  // `e2e/helpers.ts` has them, to check what the scanner finds.
  console.log(`Wrote ${target} with the corners`, corners);
} finally {
  await browser.close();
}
