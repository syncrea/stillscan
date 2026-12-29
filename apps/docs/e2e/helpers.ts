import { copyFileSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Locator, Page } from '@playwright/test';

const AXE_PATH = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

/** The made-up invoice of the try-it page. */
export const SAMPLE_PHOTO = fileURLToPath(
  new URL('../public/try/sample-invoice.jpg', import.meta.url),
);

/** Where its corners are in the photo. `scripts/sample-photo.mjs` prints them. */
export const SAMPLE_CORNERS = {
  topLeft: { x: 250, y: 89 },
  topRight: { x: 1444, y: 287 },
  bottomRight: { x: 1149, y: 1710 },
  bottomLeft: { x: 160, y: 1688 },
} as const;

/** Making a page takes about a second on a desktop and many times that on a busy CI machine. */
export const PATIENCE = { timeout: 90_000 };

/**
 * Chromium's arguments for a camera that always shows the sample picture. A
 * JPEG is a film with one frame.
 */
export const simulateCamera = (): string[] => {
  const film = join(mkdtempSync(join(tmpdir(), 'stillscan-')), 'camera.mjpeg');
  copyFileSync(SAMPLE_PHOTO, film);
  return [
    // The small headless browser has no way to ask for the camera.
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${film}`,
  ];
};

/** A grey picture of this size, as from a camera in front of a wall. */
export const showWall = (
  page: Page,
  width: number,
  height: number,
): Promise<unknown> =>
  page.addInitScript(
    ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d');
      let shade = 0;
      setInterval(() => {
        shade = 1 - shade;
        if (context) {
          context.fillStyle = `rgb(${120 + shade} 120 120)`;
          context.fillRect(0, 0, w, h);
        }
      }, 50);
      Object.defineProperty(navigator, 'mediaDevices', {
        value: Object.assign(new EventTarget(), {
          getUserMedia: async () => canvas.captureStream(20),
          enumerateDevices: async () => [],
          getSupportedConstraints: () => ({}),
        }),
      });
    },
    [width, height],
  );

export const button = (page: Page, name: string): Locator =>
  page.getByRole('button', { name, exact: true });

export const collectErrors = (page: Page): readonly string[] => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  return errors;
};

export const collectForeignRequests = (
  page: Page,
  host: string,
): readonly string[] => {
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    // Pictures the page made itself have no host.
    const isLocal = url.protocol === 'data:' || url.protocol === 'blob:';
    if (!isLocal && url.host !== host) {
      foreign.push(request.url());
    }
  });
  return foreign;
};

export const findViolations = async (
  page: Page,
): Promise<readonly string[]> => {
  await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async () => {
    const { axe } = window as unknown as { axe: typeof import('axe-core') };
    const result = await axe.run();
    return result.violations.flatMap(({ id, nodes }) =>
      nodes.map(({ target }) => `${id}: ${target.join(' ')}`),
    );
  });
};
