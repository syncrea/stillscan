/** Phones on which the test cannot run, in Chromium and in Safari's engine. Everybody still gets a file. */
import { expect, test, type Page } from '@playwright/test';

import { button, PATIENCE } from './helpers';
import { openFirstStep, PHONE_TEST, saveFile } from './phone-test-helpers';

test.skip(
  ({ isMobile, browserName }) => !isMobile && browserName === 'chromium',
  'a phone is enough',
);
test.setTimeout(180_000);

/** WebKit on Linux has no camera interface at all, so all of it is made up. */
const failCamera = (page: Page, name: string): Promise<unknown> =>
  page.addInitScript((error) => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: Object.assign(new EventTarget(), {
        getUserMedia: () => Promise.reject(new DOMException('', error)),
        enumerateDevices: async () => [],
        getSupportedConstraints: () => ({}),
      }),
    });
  }, name);

/** A grey picture of this size, as from a camera in front of a wall. */
const showWall = (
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

const skipInCamera = async (page: Page): Promise<void> =>
  page
    .getByRole('dialog')
    .getByRole('button', { name: 'Skip this step' })
    .click(PATIENCE);

const expectThanks = (page: Page): Promise<void> =>
  expect(page.getByRole('heading', { name: 'Thank you!' })).toBeFocused();

for (const [name, code] of [
  ['NotAllowedError', 'permission-denied'],
  ['NotFoundError', 'camera-not-found'],
] as const) {
  test(`${code} leads to the file at once`, async ({ page }) => {
    await failCamera(page, name);
    await openFirstStep(page);
    await skipInCamera(page);
    // The other steps would end the same way.
    await expectThanks(page);
    const { report, html } = await saveFile(page);
    expect(report.steps[0].errors[0]).toMatchObject({ code, attempt: 1 });
    expect(report.steps.map(({ outcome }) => outcome)).toEqual([
      'skipped',
      'open',
      'open',
      'open',
    ]);
    expect(html).toContain(`Page lying still, attempt 1: ${code}`);
  });
}

test('a refused camera can be tried again after leaving', async ({ page }) => {
  await failCamera(page, 'NotAllowedError');
  await openFirstStep(page);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Cancel' })
    .click(PATIENCE);
  await expect(page.getByText(/^The camera is blocked/)).toBeVisible();
  await expect(button(page, 'Try again')).toBeVisible();
  await button(page, 'Go to the results').click();
  await expectThanks(page);
});

test('too few pixels are a result', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'no picture streams on Linux');
  await showWall(page, 640, 480);
  await openFirstStep(page);
  await skipInCamera(page);
  await expectThanks(page);
  const { report } = await saveFile(page);
  expect(report.steps[0].errors[0]).toMatchObject({
    code: 'resolution-too-low',
    granted: { width: 640, height: 480 },
  });
});

test('nobody has to look for a page for ever', async ({
  page,
  browserName,
}) => {
  test.skip(browserName === 'webkit', 'no picture streams on Linux');
  await showWall(page, 1080, 1440);
  await openFirstStep(page);
  await expect(
    page.getByText('No page found? You can skip this step.'),
  ).toBeVisible(PATIENCE);
  await skipInCamera(page);
  await expect(
    page.getByRole('heading', { name: 'Now move your hand a little' }),
  ).toBeFocused();
});

test('says so when the scanner does not load, and still gives a file', async ({
  page,
}) => {
  await page.route(/\/_astro\/phone-test-scanner\./, (route) => route.abort());
  await openFirstStep(page);
  await expect(page.getByText(/^The scanner did not load/)).toBeVisible();
  for (let step = 1; step <= 4; step++) {
    if (step > 1) {
      await button(page, 'Open the camera').click();
    }
    await button(page, 'Skip this step').click();
  }
  await expectThanks(page);
  const { report } = await saveFile(page);
  expect(
    report.steps.flatMap(({ errors }) => errors.map(({ code }) => code)),
  ).toEqual(Array(4).fill('scripts-not-loaded'));
});

test('names what the browser cannot do', async ({ page }) => {
  await failCamera(page, 'NotFoundError');
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
    WebAssembly.validate = () => false;
  });
  await openFirstStep(page);
  await skipInCamera(page);
  const { html, report } = await saveFile(page);
  expect(report.support).toMatchObject({ webgl2: false, wasmSimd: false });
  expect(html).toContain('WebGL2, WebAssembly with SIMD');
});

test.describe('inside another app', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0',
  });

  test('says how to get out, lets people go on, and offers the text', async ({
    page,
  }) => {
    await failCamera(page, 'NotAllowedError');
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined });
    });
    await page.goto(PHONE_TEST);
    await expect(
      page.getByRole('heading', { name: 'You are inside Instagram' }),
    ).toBeVisible();
    await expect(page.getByText(/open this page in Safari/)).toBeVisible();
    await openFirstStep(page);
    await skipInCamera(page);
    await button(page, 'Copy as text').click();
    await expect(page.getByLabel('The results as text')).toHaveValue(
      /inside Instagram[\s\S]*\{"format":"stillscan-phone-test"/,
    );
  });
});

test.describe('sending', () => {
  const start = async (page: Page, error?: string): Promise<void> => {
    await failCamera(page, 'NotFoundError');
    await page.addInitScript((name) => {
      const shared: string[] = [];
      Object.assign(window, { shared });
      Object.assign(Navigator.prototype, {
        canShare: () => true,
        share: async ({ files = [] }: ShareData) => {
          if (name) {
            throw new DOMException('', name);
          }
          shared.push(...files.map((file) => `${file.type} ${file.name}`));
        },
      });
    }, error);
    await openFirstStep(page);
    await skipInCamera(page);
    await button(page, 'Send the file').click();
  };

  test('hands the file to the phone', async ({ page }) => {
    await start(page);
    await expect(page.getByText('Thank you! That was all.')).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as unknown as { shared: string[] }).shared,
      ),
    ).toEqual([expect.stringMatching(/^text\/html stillscan-test-.*\.html$/)]);
  });

  test('falls back to saving when the browser refuses', async ({ page }) => {
    await start(page, 'NotAllowedError');
    await expect(page.getByText(/^Sending does not work/)).toBeVisible();
    await expect(button(page, 'Send the file')).toBeHidden();
    await saveFile(page);
  });
});
