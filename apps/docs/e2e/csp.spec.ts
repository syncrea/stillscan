/** What the guide says about a content security policy, tried with the built packages and real headers. */
import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

import type { Quad } from '@syncrea/stillscan';

import { SAMPLE_CORNERS, SAMPLE_PHOTO } from './helpers';

test.skip(({ isMobile }) => isMobile, 'runs once');
test.setTimeout(240_000);

const PACKAGES = '/__packages/';
const photo = readFileSync(SAMPLE_PHOTO).toString('base64');

/** The policy in the guide, with one directive exchanged. */
const policyWith = (changes: Readonly<Record<string, string>> = {}): string =>
  Object.entries({
    'default-src': "'none'",
    'script-src': "'self' 'wasm-unsafe-eval'",
    'worker-src': "'self'",
    'connect-src': "'self'",
    'img-src': "'self' blob:",
    'style-src': "'self'",
    ...changes,
  })
    .map(([directive, value]) => `${directive} ${value}`)
    .join('; ');

interface Outcome {
  readonly isDetected?: boolean;
  /** The corner that is the farthest off, in pixels. */
  readonly cornerError?: number;
  readonly error?: string;
  /** What the scanner reported on the way. */
  readonly lastError?: string;
}

/** Imports the sample picture on a page with this policy. The hosted worker gets the same one. */
const importSample = async (
  page: Page,
  policy: string,
  hasHostedWorker: boolean,
): Promise<Outcome> => {
  const query = `?policy=${encodeURIComponent(policy)}`;
  await page.goto(`${PACKAGES}blank.html${query}`);
  return page.evaluate(
    async ({ base, workerUrl, picture, corners }) => {
      const load = (file: string): Promise<Record<string, never>> =>
        import(`${base}${file}`);
      const { createScanner } = (await load(
        'stillscan/dist/index.js',
      )) as unknown as typeof import('@syncrea/stillscan');
      const scanner = createScanner({
        model: {
          name: 'stillscan-page-detector',
          version: '0.0.0',
          format: 'onnx',
          url: `${base}model/dist/page-detector-256-fp16.onnx`,
          licence: { spdx: 'MIT' },
          input: {
            name: 'image',
            width: 256,
            height: 256,
            layout: 'nchw',
            channelOrder: 'rgb',
            dataType: 'float32',
            resize: 'stretch',
            scale: 1 / 255,
          },
          output: { type: 'corner-heatmaps', name: 'heatmaps', threshold: 0.3 },
          presence: { name: 'page', threshold: 0.5 },
        },
        ...(workerUrl && { workerUrl }),
      });
      const bytes = Uint8Array.from(atob(picture), (c) => c.charCodeAt(0));
      const result = await scanner.importImage(
        new Blob([bytes], { type: 'image/jpeg' }),
      );
      const names = Object.keys(corners) as (keyof typeof corners)[];
      const cornerErrorOf = (quad: Quad): number =>
        Math.max(
          ...names.map((name) =>
            Math.hypot(
              quad[name].x - corners[name].x,
              quad[name].y - corners[name].y,
            ),
          ),
        );
      const { lastError } = scanner.snapshot;
      scanner.dispose();
      return {
        ...(result.success
          ? {
              isDetected: result.value.isDetected,
              cornerError: cornerErrorOf(result.value.quad),
            }
          : { error: result.error.code }),
        ...(lastError && { lastError }),
      };
    },
    {
      base: PACKAGES,
      workerUrl: hasHostedWorker
        ? `${PACKAGES}stillscan/dist/scanner.worker.js${query}`
        : undefined,
      picture: photo,
      corners: SAMPLE_CORNERS,
    },
  );
};

const expectFound = ({ cornerError, ...outcome }: Outcome): void => {
  expect(outcome).toEqual({ isDetected: true });
  // Half a percent of the photo's long side.
  expect(cornerError).toBeLessThan(10);
};

test('a hosted worker needs no blob: workers', async ({ page }) => {
  expectFound(await importSample(page, policyWith(), true));
});

test('the worker inside the SDK needs worker-src blob:', async ({ page }) => {
  expectFound(
    await importSample(page, policyWith({ 'worker-src': 'blob:' }), false),
  );
  expect(await importSample(page, policyWith(), false)).toEqual({
    error: 'worker-failed',
    lastError: 'worker-failed',
  });
});

test('without WebAssembly the page is not found, and the code says so', async ({
  page,
}) => {
  const policy = policyWith({ 'script-src': "'self'" });
  expect(await importSample(page, policy, true)).toMatchObject({
    isDetected: false,
    lastError: 'model-load-failed',
  });
});
