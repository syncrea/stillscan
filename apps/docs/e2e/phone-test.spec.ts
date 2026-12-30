/** The phone test from the first tap to the file, with the real scanner. Only the camera is simulated. */
import { copyFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

import {
  button,
  collectErrors,
  collectForeignRequests,
  findViolations,
  PATIENCE,
  simulateCamera,
} from './helpers';
import { findMentions } from './hidden-pages';
import { openFirstStep, PHONE_TEST, saveFile } from './phone-test-helpers';

test.use({
  permissions: ['camera'],
  launchOptions: { args: simulateCamera() },
});

test.setTimeout(300_000);

/** Any picture in the file, whatever its format. */
const PICTURE_DATA = /data:image|base64/;

const answer = async (
  page: Page,
  question: string,
  text: string,
): Promise<void> =>
  page
    .getByRole('group', { name: question })
    .getByRole('radio', { name: text })
    .check();

const heading = (page: Page, name: string): ReturnType<Page['getByRole']> =>
  page.getByRole('heading', { name, exact: true });

/** Opens a downloaded file from the disk, as the owner does. */
const openFile = async (
  page: Page,
  path: string,
  target: string,
): Promise<void> => {
  await copyFile(path, target);
  await page.goto(pathToFileURL(target).href);
};

test('leads through all steps and hands over one file', async ({
  page,
  context,
  baseURL,
  isMobile,
}, testInfo) => {
  test.skip(!isMobile, 'runs once');
  const errors = collectErrors(page);
  const foreign = collectForeignRequests(page, new URL(baseURL ?? '').host);
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') {
      writes.push(`${request.method()} ${request.url()}`);
    }
  });

  await openFirstStep(page);
  // Nobody touches the shutter.
  await expect(heading(page, 'Your page')).toBeFocused(PATIENCE);
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(
    page.getByAltText('The scanned page', { exact: true }),
  ).toBeVisible();
  await answer(page, 'Are the edges right?', 'Yes');
  await answer(page, 'Can you read it well?', 'Partly');
  await button(page, 'Next').click();

  for (const title of ['Now move your hand a little', 'Go to a darker place']) {
    await expect(heading(page, title)).toBeFocused();
    // The same page is still in view, and has to be taken again.
    await button(page, 'Open the camera').click();
    await expect(heading(page, 'Your page')).toBeFocused(PATIENCE);
    await button(page, 'Next').click();
  }
  await expect(heading(page, 'Stay in the dark place')).toBeFocused();
  await button(page, 'Open the camera').click();
  await expect(heading(page, 'Thank you!')).toBeFocused(PATIENCE);

  await page.getByLabel('Which phone is this?').fill('Pixel <7>');
  await page.getByLabel(/^Did something go wrong/).fill('</script><b>fine</b>');

  const plain = await saveFile(page);
  expect(plain.name).toMatch(
    /^stillscan-test-pixel-7-\d{4}-\d\d-\d\d-\d{4}\.html$/,
  );
  expect(plain.html).not.toMatch(PICTURE_DATA);
  expect(plain.report.hasPictures).toBe(false);
  expect(plain.report.remarks).toBe('</script><b>fine</b>');
  expect(plain.report.phone.model).toBe('Pixel <7>');
  expect(plain.report.site.build).toMatch(/^[\w-]{8}$/);
  expect(plain.report.camera?.settings['width']).toBeGreaterThan(1000);
  expect(plain.report.frame?.video.width).toBeGreaterThan(1000);
  expect(plain.report.frame?.frame?.display).toEqual(plain.report.frame?.video);
  expect(plain.report.support.graphicsLimits?.texture).toBeGreaterThan(1000);
  expect(plain.report.steps.map(({ id, outcome }) => [id, outcome])).toEqual([
    ['lying', 'done'],
    ['moving', 'done'],
    ['dim', 'done'],
    ['merging', 'done'],
  ]);
  const [first, , , merging] = plain.report.steps;
  const [taken] = first.diagnostics.filter(({ type }) => type === 'capture');
  expect(taken).toMatchObject({
    brightness: {
      source: expect.any(Number),
      straightened: expect.any(Number),
      finished: expect.any(Number),
    },
  });
  expect(first.answers).toEqual({ edges: 'yes', reading: 'partly' });
  expect(first.page?.isDetected).toBe(true);
  expect(first.looks?.found).toBeGreaterThan(0);
  // A busy computer counts as a slow phone, and those do not merge.
  const isSlow = plain.report.steps.some(({ diagnostics }) =>
    diagnostics.some(({ type }) => type === 'slow-phone'),
  );
  const hasMerged = merging.diagnostics.some(
    (diagnostic) =>
      diagnostic.type === 'capture' &&
      diagnostic.timeline.some(({ step }) => step === 'align'),
  );
  expect(hasMerged || isSlow).toBe(true);
  // Ids and names of the camera tell people apart.
  expect(plain.html).not.toMatch(/deviceId|groupId|fake_device/);

  await page.getByLabel('Also include my scanned pages').check();
  const full = await saveFile(page);
  expect(full.report.hasPictures).toBe(true);
  expect(full.html.match(/src="data:image\/jpeg;base64,/g)).toHaveLength(8);
  const previews = await page
    .locator('[data-previews] img')
    .evaluateAll((images) => images.map((image) => image.getAttribute('src')));
  for (const preview of previews) {
    expect(full.html).toContain(preview);
  }

  await button(page, 'Start the long test').click();
  await expect(page.getByText(/^Picture 2 of 20/)).toBeVisible(PATIENCE);
  await expect(page.getByText('The long test is done.')).toBeVisible({
    timeout: 200_000,
  });
  await expect(button(page, 'Start the long test')).toBeHidden();
  const long = await saveFile(page);
  expect(
    long.report.endurance?.map(({ memory, outcome, scans, graphicsLost }) => [
      memory,
      outcome,
      scans.filter(({ isDetected }) => isDetected).length,
      graphicsLost,
    ]),
  ).toEqual([
    ['auto', 'done', 10, 0],
    ['low', 'done', 10, 0],
  ]);

  expect(foreign).toEqual([]);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);

  // The file on its own, in light and dark.
  const reader = await context.newPage();
  const readerErrors = collectErrors(reader);
  const requests: string[] = [];
  reader.on('request', (request) => requests.push(request.url()));
  for (const [i, { path }] of [plain, full].entries()) {
    const target = testInfo.outputPath(`result-${i}.html`);
    await openFile(reader, path, target);
    await expect(heading(reader, 'Pixel <7> (typed)')).toBeVisible();
    await expect(reader.locator('.remarks')).toHaveText('</script><b>fine</b>');
    await expect(reader.locator('tbody tr')).toHaveCount(4);
    for (const colorScheme of ['light', 'dark'] as const) {
      await reader.emulateMedia({ colorScheme });
      expect(
        await reader.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(412);
    }
  }
  expect(
    await reader
      .locator('img')
      .evaluateAll((images) =>
        images.every((image) => (image as HTMLImageElement).naturalWidth > 700),
      ),
  ).toBe(true);
  expect(requests.filter((url) => !/^(file|data):/.test(url))).toEqual([]);
  expect(readerErrors).toEqual([]);
});

for (const [name, code] of [
  ['a reload', 'page-reloaded'],
  ['a crash', 'page-crashed'],
] as const)
  test(`keeps finished steps and the broken one after ${name}`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, 'runs once');
    if (code === 'page-crashed') {
      // A page that crashes is not told that it ends.
      await page.addInitScript(() =>
        addEventListener('pagehide', (event) =>
          event.stopImmediatePropagation(),
        ),
      );
    }
    await openFirstStep(page);
    await expect(heading(page, 'Your page')).toBeFocused(PATIENCE);
    await button(page, 'Next').click();
    // The camera does not open before the page ends.
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = () => new Promise(() => undefined);
    });
    await button(page, 'Open the camera').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.reload();
    await expect(heading(page, 'Welcome back')).toBeFocused();
    await button(page, 'Go on').click();
    await expect(heading(page, 'Now move your hand a little')).toBeFocused();
    await expect(
      page.getByText(/^The page (was loaded again|stopped)/),
    ).toBeVisible();

    for (let left = 3; left > 0; left--) {
      if (left < 3) {
        // Skipping is offered after a try, and while the camera is open.
        await button(page, 'Open the camera').click();
        await page.keyboard.press('Escape');
      }
      await button(page, 'Skip this step').click();
    }
    const { report } = await saveFile(page);
    const [lying, moving] = report.steps;
    expect(lying.outcome).toBe('done');
    expect(moving.errors).toEqual([{ code, attempt: 1 }]);
    expect(report.steps.map(({ outcome }) => outcome)).toEqual([
      'done',
      'skipped',
      'skipped',
      'skipped',
    ]);
  });

test('goes on with the second round of the long test after a crash', async ({
  page,
  isMobile,
}, testInfo) => {
  test.skip(!isMobile, 'runs once');
  await openFirstStep(page);
  await expect(heading(page, 'Your page')).toBeFocused(PATIENCE);
  await page.evaluate(() => {
    const key = 'stillscan-phone-test-1';
    const state = JSON.parse(sessionStorage.getItem(key) ?? '{}');
    sessionStorage.setItem(
      key,
      JSON.stringify({
        ...state,
        position: 4,
        endurance: [
          {
            memory: 'auto',
            outcome: 'running',
            scans: [{ milliseconds: 900, isDetected: true }],
            graphicsLost: 1,
            cameraRestarts: 0,
          },
        ],
      }),
    );
  });
  await page.reload();
  await button(page, 'Go on').click();
  await expect(heading(page, 'Thank you!')).toBeFocused();
  await page.screenshot({
    path: testInfo.outputPath('file.png'),
    fullPage: true,
  });
  await button(page, 'Start the long test').click();
  await expect(page.getByText(/^Picture 12 of 20/)).toBeVisible(PATIENCE);
  await page.screenshot({ path: testInfo.outputPath('running.png') });
  await button(page, 'Stop').click();
  await expect(page.getByText(/^Stopped\./)).toBeVisible();
  const { report } = await saveFile(page);
  expect(report.endurance).toMatchObject([
    { memory: 'auto', outcome: 'page-crashed', graphicsLost: 1 },
    { memory: 'low', outcome: 'stopped' },
  ]);
});

test('can be skipped when the model does not load', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'runs once');
  await page.route(/\.onnx$/, (route) => route.abort());
  await openFirstStep(page);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Skip this step' })
    .click(PATIENCE);
  await expect(heading(page, 'Now move your hand a little')).toBeFocused();
});

test('is a result on a phone without WebGL', async ({
  playwright,
  baseURL,
  isMobile,
}) => {
  test.skip(!isMobile, 'runs once');
  const browser = await playwright.chromium.launch({
    // Playwright asks for WebGL in software.
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
    args: [
      ...simulateCamera(),
      '--disable-gpu',
      '--disable-software-rasterizer',
    ],
  });
  try {
    const page = await browser.newPage({ ...(baseURL && { baseURL }) });
    await openFirstStep(page);
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Skip this step' })
      .click(PATIENCE);
    // The other steps would end the same way.
    await expect(heading(page, 'Thank you!')).toBeFocused();
    const { report } = await saveFile(page);
    expect(report.support.webgl2).toBe(false);
    expect(report.steps[0].errors.map(({ code }) => code)).toContain(
      'graphics-unavailable',
    );
  } finally {
    await browser.close();
  }
});

test('is linked from nowhere', async ({ isMobile }) => {
  test.skip(!isMobile, 'runs once');
  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  expect(await findMentions(dist, '/test/', /^(test|phone-test)\//)).toEqual(
    [],
  );
});

test('is still found at its first address', async ({ page }) => {
  await page.goto('/phone-test/');
  await page.waitForURL('**/test/');
  await page.goto('/collect-photos/');
  await page.waitForURL('**/train/');
});

test('is kept out of search engines and fits every screen', async ({
  page,
}) => {
  await page.goto(PHONE_TEST);
  await expect(page.locator('meta[name=robots]')).toHaveAttribute(
    'content',
    'noindex, nofollow',
  );
  for (const width of [320, 360, 768, 1024]) {
    await page.setViewportSize({ width, height: 740 });
    const contentWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(contentWidth, `${width} px`).toBeLessThanOrEqual(width);
  }
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`is accessible in ${colorScheme}`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'runs once');
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await openFirstStep(page);
    await expect(heading(page, 'Your page')).toBeFocused(PATIENCE);
    expect(await findViolations(page)).toEqual([]);
    await button(page, 'Next').click();
    expect(await findViolations(page)).toEqual([]);
    await button(page, 'Open the camera').click();
    await page.keyboard.press('Escape');
    for (let left = 3; left > 0; left--) {
      if (left < 3) {
        await button(page, 'Open the camera').click();
        await page.keyboard.press('Escape');
      }
      await button(page, 'Skip this step').click();
    }
    await expect(heading(page, 'Thank you!')).toBeFocused();
    await page.getByLabel('Also include my scanned pages').check();
    await page.getByText('What is in the file').click();
    expect(await findViolations(page)).toEqual([]);
  });
}
