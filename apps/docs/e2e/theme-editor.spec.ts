import { expect, test, type Page } from '@playwright/test';

/** A computed style of something inside the live component. */
const styleOf = (page: Page, name: string, property: string): Promise<string> =>
  page
    .locator('stillscan-scanner')
    .getByRole('button', { name })
    .evaluate(
      (element, key) => getComputedStyle(element).getPropertyValue(key),
      property,
    );

test.beforeEach(async ({ page }) => {
  await page.goto('/components/');
  await expect(
    page.getByRole('button', { name: 'Start camera' }),
  ).toBeVisible();
});

test('the theme editor restyles the component and writes the CSS', async ({
  page,
}) => {
  const css = page.locator('[data-css]');
  await expect(css).toHaveText(
    /^stillscan-scanner \{\s+--stillscan-brand: #2438e8;\s+\}$/,
  );
  expect(await styleOf(page, 'Start camera', 'color')).toBe('rgb(36, 56, 232)');

  await page.getByLabel('Brand colour').fill('#1f7a5c');
  await page.getByLabel('Corner radius').fill('20');
  await page.getByLabel('Font').selectOption('Serif');
  await page.getByRole('radio', { name: 'Dark' }).check();

  expect(await styleOf(page, 'Start camera', 'color')).toBe('rgb(31, 122, 92)');
  expect(await styleOf(page, 'Start camera', 'border-top-left-radius')).toBe(
    '20px',
  );
  expect(await styleOf(page, 'Start camera', 'font-family')).toContain(
    'Georgia',
  );
  await expect(page.locator('stillscan-scanner')).toHaveAttribute(
    'theme',
    'dark',
  );
  await expect(css).toContainText('--stillscan-brand: #1f7a5c;');
  await expect(css).toContainText('--stillscan-radius: 20px;');
  await expect(css).toContainText(
    "--stillscan-font: Georgia, 'Times New Roman'",
  );
  await expect(page.locator('[data-html]')).toContainText('theme="dark"');

  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(css).not.toContainText('radius');
  expect(await styleOf(page, 'Start camera', 'color')).toBe('rgb(36, 56, 232)');
  await expect(page.locator('stillscan-scanner')).not.toHaveAttribute('theme');
});

test('the CSS can be copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByLabel('Brand colour').fill('#1f7a5c');
  await page.getByRole('button', { name: 'Copy CSS' }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    'stillscan-scanner {\n  --stillscan-brand: #1f7a5c;\n}',
  );
});

test('a scan in the phone ends in files for the app', async ({ page }) => {
  test.slow();
  await page.getByRole('button', { name: 'Start camera' }).click();
  await page.getByRole('button', { name: 'Take picture' }).click();
  await page.getByRole('button', { name: 'Keep page' }).click();
  await page.getByRole('button', { name: /^Finish, / }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.locator('[data-outcome]')).toHaveText(
    /^The app received 1 page as JPEG, \d+ KB in total\.$/,
  );
});
