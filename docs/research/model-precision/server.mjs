/** Serves the repo's TypeScript and some extra files to headless Chromium. */
import { createReadStream } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const here = dirname(fileURLToPath(import.meta.url));
export const root = resolve(here, '../../..');
const fromRoot = createRequire(join(root, 'package.json'));
const fromDetection = createRequire(
  join(root, 'packages/detection/package.json'),
);
const { createServer } = await import(fromRoot.resolve('vite'));
export const { chromium, webkit } = fromRoot('playwright');
export const onnxRuntime = dirname(
  fromDetection.resolve('onnxruntime-web/wasm'),
);

/**
 * @param work - Folder for everything that is made on the way.
 * @param files - Extra files to serve, by path.
 * @param onUpload - Gets the body of every POST to `/upload/<name>`.
 */
// Plain JavaScript has no types to write down.
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export const startServer = async (work, files = {}, onUpload) => {
  const alias = (find, path) => ({ find, replacement: join(root, path) });
  const server = await createServer({
    root: here,
    configFile: false,
    logLevel: 'error',
    cacheDir: join(work, `vite-${process.pid}`),
    server: {
      host: '127.0.0.1',
      port: 0,
      fs: { allow: [root, dirname(onnxRuntime)] },
    },
    resolve: {
      alias: [
        alias('@stillscan/core', 'packages/core/src/index.ts'),
        alias('@stillscan/graphics', 'packages/graphics/src/index.ts'),
        alias('@stillscan/testing', 'packages/testing/src/index.ts'),
        alias('@repo', 'packages'),
        {
          find: 'onnxruntime-web/wasm',
          replacement: join(onnxRuntime, 'ort.wasm.min.mjs'),
        },
      ],
    },
    optimizeDeps: { noDiscovery: true },
    plugins: [
      {
        name: 'serve-files',
        configureServer: ({ middlewares }) => {
          middlewares.use(async (request, response, next) => {
            const path = request.url?.split('?')[0] ?? '';
            if (request.method === 'POST') {
              const parts = [];
              for await (const part of request) parts.push(part);
              await onUpload?.(path.split('/').at(-1), Buffer.concat(parts));
              response.end();
            } else if (path === '/empty') {
              response.setHeader('content-type', 'text/html');
              response.end('<!doctype html>');
            } else if (files[path]) {
              createReadStream(files[path]).pipe(response);
            } else {
              next();
            }
          });
        },
      },
    ],
  });
  await server.listen();
  return server;
};
