/**
 * Builds each sample app with the packages as npm would get them, and scans a
 * simulated page with it in Chromium. Run it with `pnpm samples`, or
 * `pnpm samples vite` for one of them. Needs the packages built, and the
 * network for the build tools.
 */
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { promisify } from 'node:util';
import { chromium, type Browser } from 'playwright';

const run = promisify(execFile);
const here = import.meta.dirname;
const samples = ['vite', 'webpack', 'angular'] as const;
const packages = {
  '@syncrea/stillscan': 'stillscan',
  '@syncrea/stillscan-model-docaligner': 'model-docaligner',
} as const;

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
};

const serve = async (directory: string): Promise<Server> => {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    const file = pathname === '/' ? 'index.html' : normalize(pathname);
    readFile(join(directory, file)).then(
      (content) => {
        response.setHeader(
          'content-type',
          TYPES[extname(file)] ?? 'application/octet-stream',
        );
        response.end(content);
      },
      () => {
        response.statusCode = 404;
        response.end();
      },
    );
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  return server;
};

/** Runs in the page: a camera that shows a photo of a page. */
const simulateCamera = (photo: string): void => {
  navigator.mediaDevices.getUserMedia = async () => {
    const image = new Image();
    image.src = `data:image/jpeg;base64,${photo}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    setInterval(() => context?.drawImage(image, 0, 0), 50);
    return canvas.captureStream();
  };
};

/** Scans a page, and makes sure that everything came from the app's own address. */
const scan = async (
  browser: Browser,
  address: string,
  photo: string,
): Promise<void> => {
  const page = await browser.newPage();
  const problems: string[] = [];
  page.on('pageerror', ({ message }) => problems.push(message));
  page.on('response', (response) => {
    if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) {
      problems.push(`${response.status()} ${response.url()}`);
    }
  });
  const requested: string[] = [];
  page.context().on('request', (request) => requested.push(request.url()));
  await page.addInitScript(simulateCamera, photo);
  await page.goto(address);
  await page.getByRole('button', { name: 'Start' }).click();
  const state = page.locator('#state');
  try {
    await state
      .filter({ hasText: 'running, 1 pages' })
      .waitFor({ timeout: 180_000 });
  } catch {
    problems.push(`no page was scanned: "${await state.textContent()}"`);
  }
  const foreign = requested.filter(
    (url) => !url.startsWith(address) && !/^(blob|data):/.test(url),
  );
  const missing = ['.wasm', '.onnx'].filter(
    (end) => !requested.some((url) => url.endsWith(end)),
  );
  problems.push(
    ...foreign.map((url) => `asked another host: ${url}`),
    ...missing.map((end) => `did not ask for a file ending in ${end}`),
  );
  await page.close();
  if (problems.length > 0) {
    throw new Error(problems.join('\n'));
  }
};

/** Runs npm and shows its output only when it fails. */
const npm = async (cwd: string, ...args: readonly string[]): Promise<void> => {
  // pnpm's settings mean nothing to npm.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(npm|pnpm)_/i.test(name)),
  );
  try {
    await run('npm', args, { cwd, env });
  } catch (error) {
    const { stdout = '', stderr = '' } = error as {
      readonly stdout?: string;
      readonly stderr?: string;
    };
    throw new Error(`npm ${args.join(' ')} failed\n${stdout}${stderr}`, {
      cause: error,
    });
  }
};

/** Packs the published packages and returns them as dependencies. */
const packAll = async (
  pnpm: string,
  directory: string,
): Promise<Readonly<Record<string, string>>> => {
  const packed = Object.entries(packages).map(async ([name, folder]) => {
    const { stdout } = await run(
      process.execPath,
      [pnpm, 'pack', '--json', '--pack-destination', directory],
      { cwd: join(here, '../packages', folder) },
    );
    const { filename } = JSON.parse(stdout) as { readonly filename: string };
    return [name, `file:${filename}`] as const;
  });
  return Object.fromEntries(await Promise.all(packed));
};

// Set by pnpm itself; it is not on the PATH when Corepack started it.
const pnpm = process.env['npm_execpath'];
if (!pnpm?.includes('pnpm')) {
  throw new Error('run this with `pnpm samples`');
}
const wanted = process.argv.slice(2);
const directory = await mkdtemp(join(tmpdir(), 'stillscan-samples-'));
const browser = await chromium.launch();
try {
  // From the simulator in packages/testing.
  const photo = await readFile(join(here, 'camera.jpg'), 'base64');
  const archives = await packAll(pnpm, directory);
  for (const sample of samples) {
    if (wanted.length > 0 && !wanted.includes(sample)) {
      continue;
    }
    const start = performance.now();
    const app = join(directory, sample);
    await cp(join(here, sample), app, { recursive: true });
    const manifestFile = join(app, 'package.json');
    const manifest = JSON.parse(await readFile(manifestFile, 'utf8')) as {
      readonly dependencies: Readonly<Record<string, string>>;
    };
    await writeFile(
      manifestFile,
      JSON.stringify({
        ...manifest,
        dependencies: { ...manifest.dependencies, ...archives },
      }),
    );
    await npm(app, 'install', '--no-audit', '--no-fund', '--loglevel=error');
    await npm(app, 'run', 'build');
    const server = await serve(join(app, 'dist'));
    const { port } = server.address() as AddressInfo;
    try {
      await scan(browser, `http://127.0.0.1:${port}/`, photo);
    } finally {
      server.close();
    }
    console.log(
      `${sample}: scanned a page (${Math.round((performance.now() - start) / 1000)} s)`,
    );
  }
} finally {
  await browser.close();
  await rm(directory, { recursive: true, force: true });
}
