/**
 * Draws before and after pictures of simulated photos into `tmp/gallery` (not
 * in git). Off by default:
 *
 *   VITE_GALLERY=1 pnpm nx test-browser imaging --skip-nx-cache
 */
import { ENHANCEMENT_PRESETS, type Frame, type Size } from '@stillscan/core';
import { createGraphicsProvider } from '@stillscan/graphics';
import { createDocument } from '@stillscan/testing';
import { commands, server } from 'vitest/browser';
import { createEnhanceStage } from './enhance';
import { createExporter } from './export';
import { enhancementSteps } from './presets';
import { createRectifyStage } from './rectify';
import {
  context,
  ok,
  paintTestPage,
  photograph,
  softShadow,
  testPage,
  type SceneOptions,
} from './scenes.testing';

const isWanted =
  Boolean(import.meta.env['VITE_GALLERY']) && server.browser === 'chromium';

const imageSize: Size = { width: 2160, height: 2880 };
const photo = { document: testPage, paint: paintTestPage, imageSize };

const SCENES: Readonly<Record<string, SceneOptions>> = {
  even: { ...photo, coverage: 0.84, tilt: { x: 12, y: 8 } },
  shadow: {
    ...photo,
    coverage: 0.84,
    tilt: { x: 12, y: 8 },
    light: softShadow(0.35),
  },
  dim: {
    ...photo,
    brightness: 0.3,
    noise: 2,
    light: ({ x }) => [1, 0.86 - x * 0.0003, 0.6],
  },
  coloured: {
    ...photo,
    light: softShadow(0.5),
    paint: (at, colour) => {
      const [r, g, b] = paintTestPage(at, colour);
      return [r, g * 0.95, b * 0.68];
    },
  },
  form: {
    document: createDocument('form', 2),
    imageSize,
    coverage: 0.78,
    tilt: { x: 30, y: 5 },
    turn: 4,
    light: softShadow(0.5),
  },
  receipt: {
    document: createDocument('receipt', 2),
    imageSize,
    light: softShadow(0.4),
    paint: (_, [r, g, b]) => [120 + r * 0.5, 120 + g * 0.5, 120 + b * 0.5],
  },
};

const toBase64 = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};

describe.runIf(isWanted)('gallery', () => {
  const graphics = createGraphicsProvider();
  const rectify = createRectifyStage(graphics);
  const enhance = createEnhanceStage(graphics);
  const write = createExporter(graphics);

  const save = async (name: string, frame: Frame): Promise<void> => {
    const blob = ok(
      await write(frame, { format: 'jpeg', quality: 0.92 }, context),
    );
    await commands.writeFile(
      `tmp/gallery/${name}.jpg`,
      await toBase64(blob),
      'base64',
    );
  };

  it.each(Object.entries(SCENES))(
    'draws %s',
    async (name, options) => {
      const { frame, quad } = photograph(options);
      await save(`${name}-0-photo`, frame);
      const page = ok(await rectify({ frame, quad }, context));
      for (const preset of ENHANCEMENT_PRESETS) {
        const started = performance.now();
        const enhanced = ok(
          await enhance(
            {
              frame: page.frame,
              steps: enhancementSteps({ preset }),
              frameCount: 1,
            },
            context,
          ),
        );
        console.log(
          name,
          preset,
          enhanced.width,
          enhanced.height,
          `${Math.round(performance.now() - started)} ms`,
        );
        await save(`${name}-${preset}`, enhanced);
      }
    },
    120_000,
  );
});
