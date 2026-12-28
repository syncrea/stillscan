import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

const ROUTES = [
  { path: '/', heading: 'Ten shaky frames. One still page.' },
  { path: '/guide/your-first-scan/', heading: 'Your first scan' },
] as const;

const collectErrors = (page: Page): readonly string[] => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  return errors;
};

const collectForeignRequests = (
  page: Page,
  host: string,
): readonly string[] => {
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol !== 'data:' && url.host !== host) {
      foreign.push(request.url());
    }
  });
  return foreign;
};

for (const route of ROUTES) {
  test(`${route.path} loads cleanly and only from this host`, async ({
    page,
    baseURL,
  }) => {
    const errors = collectErrors(page);
    const foreign = collectForeignRequests(page, new URL(baseURL ?? '').host);
    const response = await page.goto(route.path, { waitUntil: 'networkidle' });
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      route.heading,
    );
    await expect(
      page.getByText(/in development and not on npm yet/),
    ).toBeVisible();
    expect(errors).toEqual([]);
    expect(foreign).toEqual([]);
  });

  for (const width of [360, 768, 1024]) {
    test(`${route.path} fits a ${width} px wide screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      await page.goto(route.path);
      const contentWidth = await page.evaluate(
        () => document.documentElement.scrollWidth,
      );
      expect(contentWidth).toBeLessThanOrEqual(width);
    });
  }
}

test('unknown paths get the 404 page', async ({ page }) => {
  const response = await page.goto('/does-not-exist/');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'No page in view.',
  );
});

test('light is the default, and the theme toggle is remembered', async ({
  page,
}) => {
  const background = (): Promise<string> =>
    page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  expect(await background()).toBe('rgb(245, 246, 251)');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  // The inline head script applies the choice before any content renders.
  await page.goto('/guide/your-first-scan/', { waitUntil: 'commit' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(
    page.getByRole('button', { name: 'Switch to light theme' }),
  ).toBeVisible();
  expect(await background()).toBe('rgb(11, 14, 38)');
});

test('the dark system preference applies without a choice', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
  await expect(page.locator('body')).toHaveCSS(
    'background-color',
    'rgb(11, 14, 38)',
  );
});

test('the hero moves once, and not at all under reduced motion', async ({
  page,
}) => {
  const running = (): Promise<number> =>
    page.evaluate(
      () =>
        document
          .getAnimations()
          .filter((animation) => animation.playState === 'running').length,
    );

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await expect.poll(running, { timeout: 5000 }).toBe(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await expect(page.locator('.hero .found')).toBeVisible();
});

test('the menu opens on small screens and closes with Escape', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'phone only');
  await page.goto('/');
  const link = page
    .locator('.mobile-menu')
    .getByRole('link', { name: 'Guide' });
  await expect(link).toBeHidden();
  await page.getByLabel('Menu').click();
  await expect(link).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(link).toBeHidden();
  await page.getByLabel('Menu').click();
  await link.click();
  await expect(page).toHaveURL(/\/guide\/your-first-scan\/$/);
});

test('the guide marks the section being read', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the "On this page" list is only shown on wide screens');
  await page.goto('/guide/your-first-scan/');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator('.docs-toc a[aria-current="location"]')).toHaveText(
    'Take the picture',
  );
});

test('every internal link, anchor and file in the build resolves', async ({
  isMobile,
}) => {
  test.skip(isMobile, 'runs once');
  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  const entries = await readdir(dist, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map(
      (entry) =>
        `/${relative(dist, join(entry.parentPath, entry.name)).replace(/\\/g, '/')}`,
    );
  const known = new Set(files.map((file) => file.replace(/index\.html$/, '')));

  const broken: string[] = [];
  for (const file of files.filter((name) => name.endsWith('.html'))) {
    const html = await readFile(join(dist, file), 'utf8');
    for (const [, target] of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      if (/^https?:/.test(target)) {
        continue;
      }
      const [path, anchor] = target.split('#');
      if (path !== '' && !known.has(path)) {
        broken.push(`${file} → ${target} (no such page or file)`);
      } else if (path === '' && !html.includes(`id="${anchor}"`)) {
        broken.push(`${file} → ${target} (no anchor)`);
      }
    }
  }
  expect(broken).toEqual([]);
});
