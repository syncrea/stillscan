import { stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import {
  fetchBytes,
  WASM_BYTES,
  type DownloadProgress,
  type FetchOptions,
} from './onnx-runtime';

const URL_OF_FILE = 'https://example.org/page.onnx';

/** Answers with these pieces, and then goes quiet, breaks off or ends. */
const respondWith = (
  sizes: readonly number[],
  {
    headers = {},
    end = 'close',
  }: {
    readonly headers?: Readonly<Record<string, string>>;
    readonly end?: 'close' | 'quiet' | 'break';
  } = {},
): void => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_: string, { signal }: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => {
          sizes.forEach((size) => controller.enqueue(new Uint8Array(size)));
          if (end === 'close') {
            controller.close();
          }
          signal?.addEventListener('abort', () =>
            controller.error(signal.reason),
          );
        },
        pull: (controller) => {
          if (end === 'break') {
            controller.error(new TypeError('network error'));
          }
        },
      });
      const response = new Response(body, { headers });
      Object.defineProperty(response, 'type', { value: 'basic' });
      return response;
    }),
  );
};

const progressOf = async (
  options: FetchOptions = {},
): Promise<readonly DownloadProgress[]> => {
  const seen: DownloadProgress[] = [];
  await fetchBytes(URL_OF_FILE, {
    ...options,
    onProgress: (progress) => seen.push(progress),
  });
  return seen;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the progress of a download', () => {
  it('goes by the length the server gives', async () => {
    respondWith([30, 70], { headers: { 'content-length': '100' } });
    expect(await progressOf()).toEqual([
      { received: 30, total: 100 },
      { received: 100, total: 100 },
      { received: 100, total: 100 },
    ]);
  });

  it('does not take the size of a compressed response for that of the file', async () => {
    respondWith([30, 70], {
      headers: { 'content-length': '40', 'content-encoding': 'gzip' },
    });
    const seen = await progressOf();
    expect(seen.slice(0, 2)).toEqual([{ received: 30 }, { received: 100 }]);
    // The size that is known beforehand still holds.
    expect((await progressOf({ byteSize: 100 }))[0]).toEqual({
      received: 30,
      total: 100,
    });
  });

  it('tells no share of a file that is larger than expected', async () => {
    respondWith([30, 70]);
    expect((await progressOf({ byteSize: 50 }))[1]).toEqual({ received: 100 });
  });
});

describe('a download that does not get through', () => {
  it('fails when it breaks off halfway', async () => {
    respondWith([30], { end: 'break' });
    expect(await fetchBytes(URL_OF_FILE)).toMatchObject({
      error: { code: 'model-load-failed' },
    });
  });

  it('fails when nothing arrives any more', async () => {
    vi.useFakeTimers();
    respondWith([30], { end: 'quiet' });
    const result = fetchBytes(URL_OF_FILE);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await result).toMatchObject({
      error: {
        code: 'model-load-failed',
        detail: expect.stringContaining('nothing arrived') as string,
      },
    });
  });

  it('is told apart from one that was called off', async () => {
    respondWith([30], { end: 'quiet' });
    const controller = new AbortController();
    const result = fetchBytes(URL_OF_FILE, { signal: controller.signal });
    controller.abort();
    expect(await result).toMatchObject({ error: { code: 'aborted' } });
  });
});

it('knows the size of the WASM file', async () => {
  const path = createRequire(import.meta.url).resolve(
    'onnxruntime-web/ort-wasm-simd-threaded.wasm',
  );
  expect((await stat(path)).size).toBe(WASM_BYTES);
});
