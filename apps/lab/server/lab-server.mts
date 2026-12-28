import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { reportName } from './report-name.mts';

interface LabFolders {
  readonly models: string;
  readonly results: string;
}

const MAX_REPORT_BYTES = 1_000_000;

const listModels = async (folder: string): Promise<readonly string[]> => {
  const files = await readdir(folder).catch(() => []);
  return files.filter((name) => name.endsWith('.onnx')).sort();
};

const readBody = async (
  request: IncomingMessage,
): Promise<string | undefined> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_REPORT_BYTES) {
      return undefined;
    }
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
};

const saveReport = async (
  folder: string,
  body: string,
  userAgent = '',
): Promise<string> => {
  const report = JSON.parse(body) as {
    readonly text?: unknown;
    readonly page?: unknown;
    readonly resolution?: unknown;
    readonly granted?: unknown;
  };
  const name = reportName(report, userAgent, new Date());
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, `${name}.json`),
    JSON.stringify(report, null, 2),
  );
  if (typeof report.text === 'string') {
    await writeFile(join(folder, `${name}.txt`), `${report.text}\n`);
  }
  return name;
};

const handle = async (
  request: IncomingMessage,
  response: ServerResponse,
  folders: LabFolders,
): Promise<void> => {
  const { pathname } = new URL(request.url ?? '/', 'https://lab');
  const answer = (
    status: number,
    type: string,
    body: string | Buffer,
  ): void => {
    response.writeHead(status, {
      'content-type': type,
      'cache-control': 'no-store',
    });
    response.end(body);
  };
  if (pathname === '/api/models') {
    const models = await listModels(folders.models);
    return answer(200, 'application/json', JSON.stringify(models));
  }
  if (pathname.startsWith('/models/')) {
    const name = decodeURIComponent(pathname.slice('/models/'.length));
    // Only names from the listing, so no path can lead out of the folder.
    return (await listModels(folders.models)).includes(name)
      ? answer(
          200,
          'application/octet-stream',
          await readFile(join(folders.models, name)),
        )
      : answer(404, 'text/plain', 'no such model');
  }
  if (pathname === '/api/results' && request.method === 'POST') {
    const body = await readBody(request);
    if (body === undefined) {
      return answer(413, 'text/plain', 'too large');
    }
    const name = await saveReport(
      folders.results,
      body,
      request.headers['user-agent'],
    );
    console.log(`\n  Results saved: apps/lab/results/${name}.txt`);
    return answer(200, 'text/plain', name);
  }
};

/** Private IPv4 addresses that are not container or virtual machine networks (best effort). */
const lanAddresses = (): readonly string[] =>
  Object.values(networkInterfaces())
    .flat()
    .filter(
      (address) =>
        address?.family === 'IPv4' &&
        !address.internal &&
        /^(192\.168|10)\./.test(address.address),
    )
    .map((address) => address?.address ?? '');

/**
 * Serves the models, takes the results, and prints the address for the phone.
 * It only hooks into `vite preview`: the dev server would offer the whole
 * workspace to the network.
 */
export const labServer = (folders: LabFolders): Plugin => ({
  name: 'stillscan:lab-server',
  configurePreviewServer(server) {
    server.middlewares.use(async (request, response, next) => {
      try {
        await handle(request, response, folders);
        if (!response.headersSent) {
          next();
        }
      } catch (error) {
        console.error(error);
        response.writeHead(400).end();
      }
    });
    const { port } = server.config.preview;
    server.httpServer?.once('listening', () => {
      console.log('\n  Open one of these on the phone (same Wi-Fi):');
      lanAddresses().forEach((address) =>
        console.log(
          [
            `    https://${address}:${port}/scanner.html  the complete scanner`,
            `    https://${address}:${port}/speed.html    where the time goes, one tap`,
            `    https://${address}:${port}/scan.html     a bare page with every number`,
            `    https://${address}:${port}/              measure the phone`,
          ].join('\n'),
        ),
      );
      console.log(
        '  The browser warns about the certificate, because it is self-signed. Continue anyway.\n',
      );
    });
  },
});
