/**
 * Renders the pictures that are not drawn in the page itself, with headless
 * Chromium and the self-hosted Geist fonts:
 *
 * - public/og.png (1200 x 630), the sharing image
 * - public/apple-touch-icon.png (180 x 180)
 * - src/assets/frame-single.png and frame-stacked.png, the simulated noise
 *   comparison on the landing page
 *
 * The PNGs are committed. Re-run after changing the design:
 * `pnpm nx run docs:brand-images`.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

import { sheetToQuad, toMatrix3d } from '../src/lib/perspective.ts';
import {
  createShakyOutlines,
  HERO_SCENE,
  SHEET_SIZE,
  toPoints,
} from '../src/lib/scene.ts';
import { INVOICE_LINES, SHEET_HTML } from '../src/lib/sheet.ts';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...path) => readFileSync(join(appRoot, ...path), 'utf8');
const require = createRequire(import.meta.url);

// Inlined as data URIs: a page created with setContent cannot load file:// fonts.
const fontFace = (weight) => {
  const root = dirname(require.resolve('@fontsource/geist-sans/package.json'));
  const file = join(root, 'files', `geist-sans-latin-${weight}-normal.woff2`);
  const data = readFileSync(file).toString('base64');
  return `@font-face { font-family: 'Geist Sans'; font-weight: ${weight}; src: url(data:font/woff2;base64,${data}) format('woff2'); }`;
};

const document = (
  css,
  body,
) => `<!doctype html><html><head><meta charset="utf-8">
<style>${[400, 500, 600].map(fontFace).join('\n')} body { margin: 0; } ${css}</style></head><body>${body}</body></html>`;

const { size, quad, outlines } = HERO_SCENE;
const SIGNAL = '#ff5b35';
const scene = `<div class="scene">
  <div class="sheet" style="transform: ${toMatrix3d(sheetToQuad(SHEET_SIZE, quad))}">${SHEET_HTML}</div>
  <svg width="${size.width}" height="${size.height}" fill="none" stroke-linejoin="round">
    ${createShakyOutlines(quad, outlines)
      .map(
        (outline) =>
          `<polygon points="${toPoints(outline.quad)}" stroke="#fff" stroke-width="1.5" opacity="${outline.opacity}"/>`,
      )
      .join('')}
    <polygon points="${toPoints(quad)}" stroke="${SIGNAL}" stroke-width="3"/>
    ${quad.map(({ x, y }) => `<circle cx="${x}" cy="${y}" r="7" fill="#fff" stroke="${SIGNAL}" stroke-width="3"/>`).join('')}
  </svg></div>`;

const sharingImage = document(
  `${read('src', 'styles', 'sheet.css')}
  .card { position: relative; width: 1200px; height: 630px; overflow: hidden; background: #2438e8; color: #fff; font-family: 'Geist Sans'; }
  .wordmark { position: absolute; top: 64px; left: 72px; }
  .wordmark svg { display: block; height: 56px; }
  h1 { position: absolute; left: 72px; bottom: 66px; margin: 0; width: 600px; font-size: 88px; font-weight: 600; line-height: 0.98; letter-spacing: -0.04em; }
  .scene { position: absolute; top: -24px; left: 632px; width: ${size.width}px; height: ${size.height}px; }
  .scene > svg { position: absolute; inset: 0; overflow: visible; }
  .sheet { filter: drop-shadow(0 18px 24px rgb(5 8 50 / 0.35)); }`,
  `<div class="card"><div class="wordmark">${read('public', 'brand', 'wordmark-white.svg')}</div>
  <h1>Ten shaky frames. One still page.</h1>${scene}</div>`,
);

// iOS rounds the corners itself, so the blue fills the whole square.
const touchIcon = document(
  `.icon { display: grid; place-items: center; width: 180px; height: 180px; background: #2438e8; }
  .icon svg { width: 132px; height: 132px; }`,
  `<div class="icon">${read('public', 'brand', 'mark.svg').replaceAll('#2438E8', '#fff')}</div>`,
);

/**
 * Runs in the page: three lines of the invoice as a dim, slightly blurred
 * camera frame, averaged over `frames` frames of random noise.
 */
const drawFrame = ({ lines, frames }) => {
  const canvas = window.document.querySelector('canvas');
  const { width, height } = canvas;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;

  context.fillStyle = '#d9d7d2';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#33343d';
  context.filter = 'blur(.35px)';
  context.font = "500 11px 'Geist Sans'";
  lines.forEach(({ label, amount }, index) => {
    const baseline = 22 + index * 20;
    context.textAlign = 'left';
    context.fillText(label, 10, baseline);
    context.textAlign = 'right';
    context.fillText(amount, width - 10, baseline);
  });

  const image = context.getImageData(0, 0, width, height);
  for (let pixel = 0; pixel < image.data.length; pixel += 4) {
    let sum = 0;
    for (let frame = 0; frame < frames; frame += 1) {
      const noise = (random() + random() + random()) * 62;
      // Clipped per frame, as a sensor would.
      sum += Math.max(0, Math.min(255, image.data[pixel] + noise));
    }
    image.data.fill(sum / frames, pixel, pixel + 3);
  }
  context.putImageData(image, 0, 0);
};

const browser = await chromium.launch();
try {
  const render = async (html, viewport, path, prepare) => {
    const page = await browser.newPage({ viewport });
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() =>
      Promise.all(
        [400, 500, 600].map((weight) =>
          window.document.fonts.load(`${weight} 16px 'Geist Sans'`),
        ),
      ),
    );
    await prepare?.(page);
    await page.screenshot({ path: join(appRoot, path) });
    await page.close();
    console.log(`Wrote ${path}`);
  };

  await render(sharingImage, { width: 1200, height: 630 }, 'public/og.png');
  await render(
    touchIcon,
    { width: 180, height: 180 },
    'public/apple-touch-icon.png',
  );
  const frame = document(
    'canvas { display: block; }',
    '<canvas width="360" height="75"></canvas>',
  );
  const lines = INVOICE_LINES.slice(1, 4);
  for (const [name, frames] of [
    ['frame-single', 1],
    ['frame-stacked', 10],
  ]) {
    await render(
      frame,
      { width: 360, height: 75 },
      `src/assets/${name}.png`,
      (page) => page.evaluate(drawFrame, { lines, frames }),
    );
  }
} finally {
  await browser.close();
}
