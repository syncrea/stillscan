/** The real scanner on the built site: the SDK, its worker, the model and the components. Only the camera is simulated. */
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import {
  collectErrors,
  collectForeignRequests,
  findViolations,
  PATIENCE,
  SAMPLE_PHOTO,
} from './helpers';

/** A camera that always shows the sample picture. A JPEG is a film with one frame. */
const film = join(mkdtempSync(join(tmpdir(), 'stillscan-')), 'camera.mjpeg');
copyFileSync(SAMPLE_PHOTO, film);

test.use({
  permissions: ['camera'],
  launchOptions: {
    args: [
      // The small headless browser has no way to ask for the camera.
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${film}`,
    ],
  },
});

test.setTimeout(240_000);

const LARGE_FILES = /\.(wasm|onnx)$/;

const button = (page: Page, name: string): ReturnType<Page['getByRole']> =>
  page.getByRole('button', { name, exact: true });

/** The size in the header of a JPEG file. */
const jpegSize = (
  file: Buffer,
): { readonly width: number; readonly height: number } => {
  let at = 2;
  while (at < file.length) {
    const marker = file.readUInt16BE(at);
    if (marker >= 0xffc0 && marker <= 0xffc2) {
      return {
        height: file.readUInt16BE(at + 5),
        width: file.readUInt16BE(at + 7),
      };
    }
    at += 2 + file.readUInt16BE(at + 2);
  }
  throw new Error('This is not a JPEG file');
};

/** Downloads the only page and checks that it has the shape of A4. */
const expectDownload = async (page: Page): Promise<void> => {
  const picture = page.getByRole('img', { name: 'Scanned page 1' });
  await expect(picture).toBeVisible(PATIENCE);
  const waiting = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download page 1' }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('stillscan-page-1.jpg');
  const { width, height } = jpegSize(readFileSync(await download.path()));
  expect(height / width).toBeCloseTo(Math.SQRT2, 2);
  await expect(page.locator('[data-pages] p')).toHaveText(
    new RegExp(`^${width} × ${height} pixels, \\d+(\\.\\d)? [KM]B$`),
  );
};

test('scans the page in front of the camera and hands it over', async ({
  page,
  baseURL,
}) => {
  const errors = collectErrors(page);
  const foreign = collectForeignRequests(page, new URL(baseURL ?? '').host);
  const large: string[] = [];
  page.on('request', (request) => {
    if (LARGE_FILES.test(request.url())) {
      large.push(request.url());
    }
  });
  await page.goto('/try/', { waitUntil: 'networkidle' });
  expect(large).toEqual([]);

  await button(page, 'Open the scanner').click();
  await button(page, 'Start camera').click(PATIENCE);
  // Nobody touches the shutter.
  await button(page, 'Keep page').click(PATIENCE);
  await button(page, 'Finish, 1 page').click(PATIENCE);
  await button(page, 'Done').click(PATIENCE);

  await expect(page.getByRole('heading', { name: 'Your page' })).toBeFocused(
    PATIENCE,
  );
  await expect(page.getByRole('dialog')).toBeHidden();
  await expectDownload(page);
  expect(large).toHaveLength(2);
  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);

  await button(page, 'Remove these pages').click();
  await expect(page.getByRole('img', { name: 'Scanned page 1' })).toHaveCount(
    0,
  );
});

test('makes a page of a chosen photo', async ({ page }) => {
  await page.goto('/try/');
  await button(page, 'Open the scanner').click();
  await expect(button(page, 'Choose photos')).toBeVisible(PATIENCE);
  await page
    .locator('stillscan-scanner input[type=file]')
    .setInputFiles(SAMPLE_PHOTO);
  await button(page, 'Keep page').click(PATIENCE);
  // Escape would throw the page away, so it does nothing.
  await page.keyboard.press('Escape');
  await button(page, 'Done').click(PATIENCE);
  await expectDownload(page);
});

test('straightens the sample picture, and the result is accessible', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/try/');
  await button(page, 'Use the sample picture').click();
  await expect(
    page.getByRole('heading', { name: 'The straightened sample' }),
  ).toBeFocused(PATIENCE);
  await expectDownload(page);
  await expect(page.locator('[data-state]')).toHaveText('');
  expect(await findViolations(page)).toEqual([]);
});

test('closes with Escape and gives the focus back', async ({ page }) => {
  await page.goto('/try/');
  await button(page, 'Open the scanner').click();
  await expect(button(page, 'Start camera')).toBeVisible(PATIENCE);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(button(page, 'Open the scanner')).toBeFocused();
});

test('still makes a page when the model does not load, and says so', async ({
  page,
}) => {
  await page.route(/\.onnx$/, (route) => route.abort());
  await page.goto('/try/');
  await button(page, 'Use the sample picture').click();
  await expect(page.getByRole('img', { name: 'Scanned page 1' })).toBeVisible(
    PATIENCE,
  );
  await expect(page.locator('[data-state]')).toContainText('did not load');
});

test('says why the camera cannot work', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.enumerateDevices = async () => [];
  });
  await page.goto('/try/');
  await expect(page.getByText(/^No camera was found/)).toBeVisible();

  await page.addInitScript(() => {
    Object.defineProperty(window, 'isSecureContext', { value: false });
  });
  await page.reload();
  await expect(page.getByText(/not opened over HTTPS/)).toBeVisible();
});

test('may not talk to another host', async ({ page }) => {
  await page.goto('/try/');
  const isRefused = await page.evaluate(async () => {
    const refusal = new Promise((resolve) =>
      document.addEventListener('securitypolicyviolation', resolve),
    );
    const request = fetch('https://example.com/').catch(() => undefined);
    await Promise.all([refusal, request]);
    return true;
  });
  expect(isRefused).toBe(true);
});
