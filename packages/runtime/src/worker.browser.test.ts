/// <reference types="./inline-worker" />
import { createFrame, type Frame } from '@stillscan/core';
import { startWorker, type WorkerClient, type WorkerOptions } from './client';
import type { TestOperations } from './echo.worker.testing';
import source from './echo.worker.testing.ts?inline-worker';

const redCanvas = (): OffscreenCanvas => {
  const canvas = new OffscreenCanvas(8, 4);
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = 'rgb(200, 0, 0)';
    context.fillRect(0, 0, 8, 4);
  }
  return canvas;
};

const bitmapFrame = async (): Promise<Frame> =>
  createFrame({
    type: 'bitmap',
    bitmap: await createImageBitmap(redCanvas()),
  });

const start = async (
  options: WorkerOptions,
): Promise<WorkerClient<TestOperations>> => {
  const result = await startWorker<TestOperations>(options);
  if (!result.success) {
    throw new Error(result.error.detail);
  }
  return result.value;
};

describe('the worker', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('runs inlined and takes bitmaps', async () => {
    const client = await start({ source });
    const frame = await bitmapFrame();
    const result = await client.call('measure', { frame });
    expect(frame.isClosed).toBe(true);
    expect(result).toMatchObject({
      success: true,
      value: { red: 200, frame: { width: 8, height: 4, isClosed: false } },
    });
    client.close();
    expect(
      await client.call('measure', { frame: await bitmapFrame() }),
    ).toMatchObject({ error: { code: 'aborted' } });
  });

  it('copies bitmaps and video frames that the caller keeps', async () => {
    const client = await start({ source });
    const videoFrame = new VideoFrame(redCanvas(), { timestamp: 0 });
    const frames = [
      await bitmapFrame(),
      createFrame({ type: 'video-frame', videoFrame }),
    ];
    for (const frame of frames) {
      const result = await client.call(
        'measure',
        { frame },
        { keepFrames: true },
      );
      expect(result.success && Math.abs(result.value.red - 200)).toBeLessThan(
        4,
      );
      expect(frame.isClosed).toBe(false);
      frame.close();
    }
    client.close();
  });

  it('moves video frames', async () => {
    const client = await start({ source });
    const videoFrame = new VideoFrame(redCanvas(), { timestamp: 0 });
    const frame = createFrame({ type: 'video-frame', videoFrame });
    const result = await client.call('measure', { frame });
    expect(result.success).toBe(true);
    expect(videoFrame.format).toBeNull();
    client.close();
  });

  it('runs from a URL of the app', async () => {
    const client = await start({
      workerUrl: new URL('./echo.worker.testing.ts', import.meta.url),
    });
    const result = await client.call('measure', { frame: await bitmapFrame() });
    expect(result.success).toBe(true);
    client.close();
  });

  it('fails with a code when the file is missing', async () => {
    expect(await startWorker({ workerUrl: '/missing.js' })).toMatchObject({
      success: false,
      error: { code: 'worker-failed' },
    });
  });

  it('fails with a code when a policy forbids inlined workers', async () => {
    const iframe = document.createElement('iframe');
    iframe.srcdoc = `<meta http-equiv="Content-Security-Policy" content="worker-src 'self'">`;
    await new Promise((resolve) => {
      iframe.onload = resolve;
      document.body.append(iframe);
    });
    // A worker made with the frame's constructor falls under the frame's policy.
    const { Worker: Restricted } = iframe.contentWindow as unknown as {
      readonly Worker: typeof Worker;
    };
    vi.stubGlobal('Worker', Restricted);
    expect(await startWorker({ source })).toMatchObject({
      success: false,
      error: { code: 'worker-failed' },
    });
    iframe.remove();
  });

  it('answers open calls when the worker crashes', async () => {
    const client = await start({ source });
    expect(await client.call('crash', {} as never)).toMatchObject({
      success: false,
      error: { code: 'worker-failed' },
    });
  });
});
