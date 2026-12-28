import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

const ROUTES = [
  { path: '/', heading: 'Ten shaky frames. One still page.' },
  { path: '/components/', heading: 'Components' },
  { path: '/guide/install/', heading: 'Install' },
  { path: '/guide/your-first-scan/', heading: 'Your first scan' },
  { path: '/guide/hosting/', heading: 'Hosting the files' },
  { path: '/guide/camera/', heading: 'Camera and permissions' },
  { path: '/guide/hints-and-errors/', heading: 'Hints and errors' },
  { path: '/guide/image-quality/', heading: 'Capture and image quality' },
  { path: '/guide/pages/', heading: 'Pages and corrections' },
  { path: '/guide/looks-and-export/', heading: 'Looks and export' },
  {
    path: '/guide/offline-and-csp/',
    heading: 'Offline use and security policy',
  },
  { path: '/guide/privacy/', heading: 'Privacy' },
  { path: '/guide/browser-support/', heading: 'Browser support' },
  { path: '/guide/own-model/', heading: 'Use another model' },
  { path: '/guide/replace-a-step/', heading: 'Replace a step' },
] as const;

const AXE_PATH = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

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
    // Pictures the page made itself have no host.
    const isLocal = url.protocol === 'data:' || url.protocol === 'blob:';
    if (!isLocal && url.host !== host) {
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

  test(`${route.path} fits every screen`, async ({ page }) => {
    await page.goto(route.path);
    for (const width of [320, 360, 768, 1024]) {
      await page.setViewportSize({ width, height: 740 });
      const contentWidth = await page.evaluate(
        () => document.documentElement.scrollWidth,
      );
      expect(contentWidth, `${width} px`).toBeLessThanOrEqual(width);
    }
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`${route.path} is accessible in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.goto(route.path, { waitUntil: 'networkidle' });
      await page.addScriptTag({ path: AXE_PATH });
      const violations = await page.evaluate(async () => {
        const { axe } = window as unknown as { axe: typeof import('axe-core') };
        const result = await axe.run();
        return result.violations.flatMap(({ id, nodes }) =>
          nodes.map(({ target }) => `${id}: ${target.join(' ')}`),
        );
      });
      expect(violations).toEqual([]);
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
  await expect(page).toHaveURL(/\/guide\/install\/$/);
});

test('the guide marks the section being read', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the "On this page" list is only shown on wide screens');
  await page.goto('/guide/your-first-scan/');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator('.docs-toc a[aria-current="location"]')).toHaveText(
    'With the SDK alone',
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

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the components page explains itself', async ({ page }) => {
    await page.goto('/components/');
    await expect(page.locator('stillscan-scanner + noscript p')).toBeVisible();
    await expect(page.getByLabel('Brand colour')).toBeDisabled();
    await expect(page.locator('td code').first()).toHaveText(
      '--stillscan-brand',
    );
  });
});
