/// <reference types="@stillscan/runtime/inline-worker" />
import {
  createFrame,
  type Frame,
  type FrameContent,
  type ModelDefinition,
  type ModelInput,
  type PixelImage,
} from '@stillscan/core';
import { startWorker, type WorkerClient } from '@stillscan/runtime';
import wasmFile from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { resolveModelUrl } from './model-url';
import type { TestOperations } from './detection.worker.testing';
import source from './detection.worker.testing.ts?inline-worker';
import { dotModel, type TestModelOptions } from './onnx.testing';

const SIZE = 64;
const wasmUrl = new URL(wasmFile, location.href).href;

/** A colour per corner, as `dotModel` expects them for RGB input. */
const RGB_DOTS = ['#f00', '#0f0', '#00f', '#fff'] as const;

const FRAME_SIZE = { width: 320, height: 640 };
const CORNERS = {
  topLeft: { x: 80, y: 120 },
  topRight: { x: 240, y: 100 },
  bottomRight: { x: 260, y: 520 },
  bottomLeft: { x: 60, y: 540 },
};

const drawDots = (colours: readonly string[]): OffscreenCanvas => {
  const canvas = new OffscreenCanvas(FRAME_SIZE.width, FRAME_SIZE.height);
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('no 2D canvas');
  }
  context.fillRect(0, 0, canvas.width, canvas.height);
  Object.values(CORNERS).forEach(({ x, y }, i) => {
    context.fillStyle = colours[i];
    // White is in all channels, so it is smaller than the pure colours.
    const radius = i === 3 ? 20 : 32;
    context.beginPath();
    context.ellipse(x, y, radius, radius, 0, 0, 2 * Math.PI);
    context.fill();
  });
  return canvas;
};

const contents: Readonly<
  Record<
    FrameContent['type'],
    (canvas: OffscreenCanvas) => Promise<FrameContent>
  >
> = {
  pixels: async (canvas) => {
    const { width, height } = canvas;
    const data = canvas.getContext('2d')?.getImageData(0, 0, width, height);
    const pixels: PixelImage = {
      format: 'rgba8',
      width,
      height,
      data: data?.data as Uint8ClampedArray<ArrayBuffer>,
    };
    return { type: 'pixels', pixels };
  },
  bitmap: async (canvas) => ({
    type: 'bitmap',
    bitmap: await createImageBitmap(canvas),
  }),
  'video-frame': async (canvas) => ({
    type: 'video-frame',
    videoFrame: new VideoFrame(canvas, { timestamp: 0 }),
  }),
};

const dotFrame = async (
  type: FrameContent['type'] = 'pixels',
  colours: readonly string[] = RGB_DOTS,
): Promise<Frame> => createFrame(await contents[type](drawDots(colours)));

const definition = (
  input: Partial<ModelInput> = {},
  model: Partial<TestModelOptions> = {},
): ModelDefinition => ({
  name: 'dots',
  version: '1',
  format: 'onnx',
  url: URL.createObjectURL(
    new Blob([
      dotModel({
        size: SIZE,
        layout: input.layout,
        dataType: input.dataType,
        ...model,
      }) as Uint8Array<ArrayBuffer>,
    ]),
  ),
  licence: { spdx: 'MIT' },
  input: {
    width: SIZE,
    height: SIZE,
    layout: 'nchw',
    channelOrder: 'rgb',
    dataType: 'float32',
    resize: 'stretch',
    scale: 1 / 255,
    ...input,
  },
  output: { type: 'corner-heatmaps', threshold: 0.5 },
});

let client: WorkerClient<TestOperations>;

const start = async (): Promise<void> => {
  const started = await startWorker<TestOperations>({ source });
  if (!started.success) {
    throw new Error(started.error.detail);
  }
  client = started.value;
};

const load = (model: ModelDefinition, url = wasmUrl) =>
  client.call('load', { model, wasmUrl: url });

const requests = async (): Promise<readonly string[]> => {
  const result = await client.call('requests', {});
  return result.success ? result.value : ['unknown'];
};

const expectCorners = (
  result: Awaited<ReturnType<typeof client.call<'detect'>>>,
): void => {
  if (!result.success || !result.value.found) {
    throw new Error(`nothing found: ${JSON.stringify(result)}`);
  }
  const { quad } = result.value;
  Object.entries(CORNERS).forEach(([name, { x, y }]) => {
    const corner = quad[name as keyof typeof CORNERS];
    // A heatmap pixel covers 5 x 10 frame pixels.
    expect(Math.abs(corner.x - x), `${name} x`).toBeLessThan(2.5);
    expect(Math.abs(corner.y - y), `${name} y`).toBeLessThan(5);
  });
};

beforeEach(start);
afterEach(() => client.close());

describe('createDetector', () => {
  it.each([
    ['float32, nchw, rgb, stretched', {}],
    ['float16', { dataType: 'float16' }],
    ['nhwc', { layout: 'nhwc' }],
    ['letterboxed', { resize: 'letterbox' }],
    [
      'float16, nhwc, letterboxed',
      { dataType: 'float16', layout: 'nhwc', resize: 'letterbox' },
    ],
  ] as const)('runs a model with %s input', async (_, input) => {
    expect(await load(definition(input))).toMatchObject({ success: true });
    expectCorners(await client.call('detect', { frame: await dotFrame() }));
  });

  it('swaps the channels for a BGR model', async () => {
    await load(definition({ channelOrder: 'bgr' }));
    const [red, green, blue, white] = RGB_DOTS;
    const frame = await dotFrame('pixels', [blue, green, red, white]);
    expectCorners(await client.call('detect', { frame }));
  });

  it.each(['pixels', 'bitmap', 'video-frame'] as const)(
    'reads %s',
    async (type) => {
      await load(definition());
      const frame = await dotFrame(type);
      expectCorners(await client.call('detect', { frame }));
    },
  );

  it('respects what the model says about whether there is a page', async () => {
    const model = {
      ...definition(),
      presence: { name: 'presence', threshold: 0.9 },
    };
    await load(model);
    expectCorners(await client.call('detect', { frame: await dotFrame() }));
    await load({ ...model, presence: { name: 'presence', threshold: 1.1 } });
    expect(
      await client.call('detect', { frame: await dotFrame() }),
    ).toMatchObject({ value: { found: false } });
  });

  it('finishes the running detection before it disposes', async () => {
    await load(definition());
    const result = await client.call('disposeEarly', {
      frame: await dotFrame(),
    });
    expect(result).toMatchObject({
      value: [
        { success: true },
        { success: false, error: { code: 'detection-failed' } },
      ],
    });
  });

  it('stops loading when aborted', async () => {
    const result = await client.call(
      'load',
      { model: definition(), wasmUrl },
      { signal: AbortSignal.timeout(1) },
    );
    expect(result).toMatchObject({ error: { code: 'aborted' } });
    // And can start again afterwards.
    expect(await load(definition())).toMatchObject({ success: true });
  });
});

describe('a model that cannot be loaded', () => {
  const failure = (detail: RegExp) => ({
    success: false,
    error: {
      code: 'model-load-failed',
      detail: expect.stringMatching(detail) as string,
    },
  });
  const missing = new URL('/no-such-file.onnx', location.href).href;
  // What a single-page app answers to an address it does not know.
  const webPage = URL.createObjectURL(
    new Blob(['<!doctype html><title>Home</title>'], { type: 'text/html' }),
  );

  it.each([
    ['missing', () => ({ ...definition(), url: missing }), /no-such-file/],
    ['a web page', () => ({ ...definition(), url: webPage }), /./],
    ['a relative URL', () => ({ ...definition(), url: 'page.onnx' }), /./],
    ['of another size', () => definition({}, { size: 32 }), /dimension/i],
    [
      'of another type',
      () => definition({}, { dataType: 'float16' }),
      /float16/,
    ],
    [
      'without the named output',
      () => ({
        ...definition(),
        output: { ...definition().output, name: 'other' },
      }),
      /other/,
    ],
    [
      'with another output shape',
      () => ({
        ...definition(),
        output: { ...definition().output, name: 'presence' },
      }),
      /heatmaps/,
    ],
    [
      'with a presence that is not one number',
      () => ({
        ...definition(),
        presence: { name: 'heatmaps', threshold: 0.5 },
      }),
      /one number/,
    ],
  ])('%s', async (_, model, detail) => {
    expect(await load(model())).toEqual(failure(detail));
    // The worker is not spoilt.
    expect(await load(definition())).toMatchObject({ success: true });
  });

  it('fails the same way when the WASM file is wrong, without a fallback', async () => {
    expect(await load(definition(), missing)).toEqual(failure(/no-such-file/));
    expect(await load(definition(), webPage)).toEqual(failure(/not a WASM/));
    const hosts = (await requests())
      .filter((url) => !url.startsWith('blob:'))
      .map((url) => new URL(url).origin);
    expect(new Set(hosts)).toEqual(new Set([location.origin]));
    expect(await load(definition())).toMatchObject({ success: true });
  });
});

it('resolves a relative model URL against the page', () => {
  const model = { ...definition(), url: 'models/page.onnx' };
  expect(resolveModelUrl(model, 'https://example.org/app/').url).toBe(
    'https://example.org/app/models/page.onnx',
  );
});
