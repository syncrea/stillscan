/** Collects photos with the real scanner. Only the camera is simulated. */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

import type { PhotoSet } from '../src/lib/photo-set';
import {
  button,
  collectErrors,
  collectForeignRequests,
  findViolations,
  PATIENCE,
  SAMPLE_CORNERS,
  showWall,
  simulateCamera,
} from './helpers';
import { findMentions } from './hidden-pages';

const ADDRESS = '/collect-photos/';
/** The sample picture's size. */
const SAMPLE = { width: 1536, height: 2048 };

test.use({
  permissions: ['camera'],
  launchOptions: { args: simulateCamera() },
});
test.setTimeout(150_000);
test.skip(({ isMobile }) => !isMobile, 'made for phones');

const title = (page: Page, name: string): ReturnType<Page['getByRole']> =>
  page.getByRole('heading', { name, exact: true });

const openCamera = async (page: Page): Promise<void> => {
  await page.goto(ADDRESS);
  await button(page, 'Open the camera').click();
};

const save = async (
  page: Page,
): Promise<{ readonly html: string; readonly set: PhotoSet }> => {
  const waiting = page.waitForEvent('download');
  await button(page, 'Save the file').click();
  const download = await waiting;
  expect(download.suggestedFilename()).toMatch(/^stillscan-photos-.*\.html$/);
  const html = await readFile(await download.path(), 'utf8');
  const json = /id="photos">(.*)<\/script>/.exec(html)?.[1] ?? '';
  return { html, set: JSON.parse(json) as PhotoSet };
};

test('scan, correct, confirm, next, and one file at the end', async ({
  page,
  baseURL,
}, testInfo) => {
  const errors = collectErrors(page);
  const foreign = collectForeignRequests(page, new URL(baseURL ?? '').host);
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') {
      writes.push(request.url());
    }
  });
  await openCamera(page);

  // The first one is taken by itself, and is right.
  await expect(title(page, 'Check the corners')).toBeVisible(PATIENCE);
  await page.screenshot({ path: testInfo.outputPath('review.png') });
  expect(await findViolations(page)).toEqual([]);
  await button(page, 'Confirm').click();
  await expect(page.getByText('1 photo. Show a page.')).toBeVisible(PATIENCE);
  await expect(title(page, 'Check the corners')).toBeHidden();

  // The same page is still in view, and is not taken again by itself.
  await page.waitForTimeout(3000);
  await expect(title(page, 'Check the corners')).toBeHidden();

  // The second one is taken by hand and corrected.
  const shutter = page.getByRole('button', { name: 'Take picture' });
  await shutter.click();
  await expect(title(page, 'Check the corners')).toBeVisible(PATIENCE);
  await page.getByRole('button', { name: 'Top left corner' }).focus();
  await page.keyboard.press('Shift+ArrowRight');
  await page.screenshot({ path: testInfo.outputPath('magnifier.png') });
  await button(page, 'Confirm').click();
  await expect(page.getByText('2 photos. Show a page.')).toBeVisible(PATIENCE);

  // The third one is thrown away, the fourth has no page.
  await shutter.click();
  await expect(title(page, 'Check the corners')).toBeVisible(PATIENCE);
  await button(page, 'Discard').click();
  await expect(page.getByText('2 photos. Show a page.')).toBeVisible();
  await shutter.click();
  await expect(title(page, 'Check the corners')).toBeVisible(PATIENCE);
  await button(page, 'No page here').click();
  await expect(page.getByText('3 photos. Show a page.')).toBeVisible(PATIENCE);

  await button(page, 'Done').click();
  await expect(title(page, '3 photos')).toBeFocused();
  expect(await findViolations(page)).toEqual([]);

  // They are still there after a reload.
  await page.reload();
  await expect(title(page, '3 photos')).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('photos.png'),
    fullPage: true,
  });
  const { html, set } = await save(page);
  expect(set.photos).toHaveLength(3);
  const [right, corrected, empty] = set.photos;
  expect(Math.max(right.width, right.height)).toBe(512);
  const expected = (
    ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'] as const
  ).map((corner) => SAMPLE_CORNERS[corner]);
  // All that the camera saw, and not only the page.
  expect(right.width / right.height).toBeCloseTo(
    SAMPLE.width / SAMPLE.height,
    2,
  );
  right.corners?.forEach(([x, y], i) => {
    expect(x / right.width).toBeCloseTo(expected[i].x / SAMPLE.width, 2);
    expect(y / right.height).toBeCloseTo(expected[i].y / SAMPLE.height, 2);
  });
  expect(right.corners).toEqual(right.suggested);
  expect(right.model).toMatch(/^stillscan-page-detector (?!0\.0\.0)\d/);
  const moved =
    (corrected.corners?.[0][0] ?? 0) - (corrected.suggested?.[0][0] ?? 0);
  expect(moved).toBeCloseTo(512 / 40, 0);
  expect(empty.corners).toBeUndefined();
  expect(empty.suggested).toBeDefined();
  expect(html.match(/data:image\/jpeg/g)).toHaveLength(3);
  expect(html.length).toBeLessThan(600_000);
  const keep = process.env['KEEP_PHOTO_SET'];
  if (keep) {
    await writeFile(keep, html);
  }

  await button(page, 'Delete photo 3').click();
  await expect(title(page, '2 photos')).toBeVisible();
  await button(page, 'Delete all photos').click();
  await button(page, 'Really delete 2 photos?').click();
  await expect(title(page, 'Help the scanner find pages')).toBeVisible();
  await page.reload();
  await expect(title(page, 'Help the scanner find pages')).toBeVisible();

  expect(writes).toEqual([]);
  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});

test('leaves the camera with Escape and opens it again', async ({ page }) => {
  await openCamera(page);
  await expect(title(page, 'Check the corners')).toBeVisible(PATIENCE);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await button(page, 'Open the camera').click();
  await page
    .getByRole('button', { name: 'Take picture' })
    .click({ ...PATIENCE, trial: true });
  await expect(button(page, 'Done')).toBeVisible();
});

test('asks for the corners when no page was found', async ({ page }) => {
  await showWall(page, 1200, 1600);
  await openCamera(page);
  await page.getByRole('button', { name: 'Take picture' }).click(PATIENCE);
  await expect(page.getByText(/^No page was found/)).toBeVisible(PATIENCE);
  // The outline is still the whole picture.
  await button(page, 'Confirm').click();
  await expect(page.getByText(/^Drag the corners onto the page/)).toBeVisible(
    PATIENCE,
  );
  await page.getByRole('button', { name: 'Top left corner' }).focus();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Shift+ArrowRight');
  }
  await button(page, 'Confirm').click();
  await expect(page.getByText('1 photo. Show a page.')).toBeVisible(PATIENCE);
  await button(page, 'Done').click();
  const { set } = await save(page);
  expect(set.photos[0].suggested).toBeUndefined();
  expect(set.photos[0].corners?.[0][0]).toBeGreaterThan(40);
});

test('says what to do when the camera is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('', 'NotAllowedError'));
  });
  await openCamera(page);
  await expect(page.getByRole('alert')).toContainText(
    'The camera is blocked.',
    PATIENCE,
  );
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('is linked from nowhere, kept out of search engines and fits every screen', async ({
  page,
}) => {
  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  expect(
    await findMentions(
      dist,
      'collect-photos',
      /^(collect-photos\/|_astro\/collect)/,
    ),
  ).toEqual([]);
  await page.goto(ADDRESS);
  await expect(page.locator('meta[name=robots]')).toHaveAttribute(
    'content',
    'noindex, nofollow',
  );
  expect(await findViolations(page)).toEqual([]);
  for (const width of [320, 360, 768, 1024]) {
    await page.setViewportSize({ width, height: 740 });
    const contentWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(contentWidth, `${width} px`).toBeLessThanOrEqual(width);
  }
});
