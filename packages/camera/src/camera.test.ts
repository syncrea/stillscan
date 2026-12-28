import type { Size } from '@stillscan/core';
import { createCamera, type CameraOptions } from './camera';
import type { CameraEnvironment } from './environment';
import {
  createFakeEnvironment,
  FakeStream,
  FakeVideo,
  settle,
} from './fakes.testing';

const setUp = (
  options: Partial<CameraOptions> = {},
  environment?: Partial<CameraEnvironment>,
) => {
  const video = new FakeVideo();
  const fake = createFakeEnvironment(environment);
  const ended: string[] = [];
  const sizes: Size[] = [];
  const camera = createCamera({
    video: video.asElement(),
    environment: fake.environment,
    onEnded: ({ code }) => ended.push(code),
    onSizeChange: (size) => sizes.push(size),
    ...options,
  });
  return { video, fake, ended, sizes, camera };
};

const named = (name: string): Error => Object.assign(new Error('x'), { name });

describe('start', () => {
  it('asks for 4K from the rear camera and reports what was granted', async () => {
    const { camera, fake, video } = setUp();
    expect(await camera.start()).toEqual({
      success: true,
      value: { size: { width: 3840, height: 2160 }, deviceId: 'rear' },
    });
    expect(fake.requests).toEqual([
      {
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 4096 },
          height: { ideal: 3072 },
        },
      },
    ]);
    expect(video).toMatchObject({ muted: true, playsInline: true });
    expect(camera.isRunning).toBe(true);
  });

  it.each([
    ['NotAllowedError', 'permission-denied'],
    ['SecurityError', 'permission-denied'],
    ['NotFoundError', 'camera-not-found'],
    ['OverconstrainedError', 'camera-not-found'],
    ['NotReadableError', 'camera-in-use'],
    ['AbortError', 'camera-in-use'],
    ['TypeError', 'camera-unsupported'],
  ])('turns %s into %s', async (name, code) => {
    const { camera, fake } = setUp();
    fake.grant = () => Promise.reject(named(name));
    expect(await camera.start()).toMatchObject({ error: { code } });
    expect(camera.isRunning).toBe(false);
  });

  it.each([
    [{ isSecureContext: false }, /https/],
    [{ mediaDevices: undefined }, /mediaDevices/],
    [{ canReadFrames: false }, /VideoFrame/],
  ])('says what the page lacks: %o', async (environment, detail) => {
    const { camera } = setUp({}, environment);
    expect(await camera.start()).toEqual({
      success: false,
      error: {
        code: 'camera-unsupported',
        detail: expect.stringMatching(detail),
      },
    });
  });

  it('refuses a short side under 1080, however the phone is held, and releases the camera', async () => {
    const { camera, fake, video } = setUp();
    const granted = { width: 720, height: 1280 };
    fake.grant = async () => new FakeStream(granted);
    expect(await camera.start()).toEqual({
      success: false,
      error: { code: 'resolution-too-low', granted },
    });
    expect(fake.streams[0].track.readyState).toBe('ended');
    expect(video.srcObject).toBeNull();
  });

  it('accepts less when the app says so', async () => {
    const { camera, fake } = setUp({ minShortSide: 720 });
    fake.grant = async () => new FakeStream({ width: 1280, height: 720 });
    expect(await camera.start()).toMatchObject({ success: true });
  });

  it('releases the camera when the video does not play', async () => {
    const { camera, fake, video } = setUp();
    video.playError = named('NotAllowedError');
    expect(await camera.start()).toMatchObject({
      error: { code: 'camera-unsupported', detail: /play/ },
    });
    expect(fake.streams[0].track.readyState).toBe('ended');
  });

  it('turns on continuous focus only where it is offered and off', async () => {
    const { camera, fake } = setUp();
    const stream = new FakeStream({ width: 3840, height: 2160 });
    stream.track.settings = { focusMode: 'manual' };
    stream.track.capabilities = { focusMode: ['manual', 'continuous'] };
    fake.grant = async () => stream;
    await camera.start();
    expect(stream.track.applied).toEqual([
      { advanced: [{ focusMode: 'continuous' }] },
    ]);
  });
});

describe('races', () => {
  it('stops while the permission question is open, and releases a late camera', async () => {
    const { camera, fake, video } = setUp();
    let allow: (stream: FakeStream) => void = () => undefined;
    fake.grant = () => new Promise((resolve) => (allow = resolve));
    const starting = camera.start();
    await settle();
    camera.stop();
    expect(await starting).toMatchObject({ error: { code: 'aborted' } });
    allow(new FakeStream({ width: 3840, height: 2160 }));
    await settle();
    expect(fake.streams[0].track.readyState).toBe('ended');
    expect(video.srcObject).toBeNull();
  });

  it('lets the last of two starts win and never opens two cameras at once', async () => {
    const { camera, fake, video } = setUp();
    let open = 0;
    let mostOpen = 0;
    fake.grant = async () => {
      open++;
      mostOpen = Math.max(mostOpen, open);
      await settle();
      open--;
      return new FakeStream({ width: 3840, height: 2160 });
    };
    const first = camera.start('a');
    await Promise.resolve();
    const second = camera.start('b');
    expect(await first).toMatchObject({ error: { code: 'aborted' } });
    expect(await second).toMatchObject({ success: true });
    expect(mostOpen).toBe(1);
    const live = fake.streams.filter(
      ({ track }) => track.readyState === 'live',
    );
    expect(live).toEqual([video.srcObject]);
  });
});

describe('while running', () => {
  it('switches: releases the old camera before opening the exact new one', async () => {
    const { camera, fake } = setUp();
    await camera.start();
    fake.grant = async () => {
      expect(fake.streams[0].track.readyState).toBe('ended');
      return new FakeStream({ width: 1920, height: 1080 });
    };
    expect(await camera.switchTo('wide')).toMatchObject({
      value: { size: { width: 1920, height: 1080 } },
    });
    expect(fake.requests[1].video).toMatchObject({
      deviceId: { exact: 'wide' },
    });
  });

  it('reports a camera that ends by itself once, and starts again', async () => {
    const { camera, fake, ended, video } = setUp();
    await camera.start();
    fake.streams[0].track.end();
    expect(ended).toEqual(['camera-ended']);
    expect(camera.isRunning).toBe(false);
    expect(video.srcObject).toBeNull();
    expect(await camera.start()).toMatchObject({ success: true });
  });

  it('says nothing about a camera the app stopped', async () => {
    const { camera, fake, ended } = setUp();
    await camera.start();
    camera.stop();
    camera.stop();
    fake.streams[0].track.end();
    fake.showPage();
    expect(ended).toEqual([]);
  });

  it('plays on when the page is visible again, or reports that the camera is gone', async () => {
    const { camera, fake, video, ended } = setUp();
    await camera.start();
    fake.showPage();
    expect(video.plays).toBe(2);
    fake.streams[0].track.stop();
    fake.showPage();
    expect(ended).toEqual(['camera-ended']);
  });

  it('reports the new size when the phone is turned', async () => {
    const { camera, video, sizes } = setUp();
    await camera.start();
    video.resize({ width: 3840, height: 2160 });
    video.resize({ width: 2160, height: 3840 });
    expect(sizes).toEqual([{ width: 2160, height: 3840 }]);
    expect(camera.size).toEqual({ width: 2160, height: 3840 });
  });

  it('lists cameras only, and none before permission', async () => {
    const devices = [
      { kind: 'videoinput', deviceId: '', label: '' },
      { kind: 'audioinput', deviceId: 'mic', label: 'Mikrofon' },
      { kind: 'videoinput', deviceId: 'rear', label: 'Rückkamera' },
    ] as MediaDeviceInfo[];
    const { camera } = setUp(
      {},
      {
        mediaDevices: {
          getUserMedia: () => Promise.reject(new Error()),
          enumerateDevices: async () => devices,
        },
      },
    );
    expect(await camera.listDevices()).toEqual([
      { deviceId: 'rear', label: 'Rückkamera' },
    ]);
  });
});

describe('torch', () => {
  it('works where the running camera has one', async () => {
    const { camera, fake } = setUp();
    expect(await camera.setTorch(true)).toMatchObject({
      error: { code: 'not-running' },
    });
    await camera.start();
    expect(camera.hasTorch()).toBe(false);
    expect(await camera.setTorch(true)).toMatchObject({
      error: { code: 'camera-unsupported' },
    });
    const [{ track }] = fake.streams;
    track.capabilities = { torch: true };
    expect(camera.hasTorch()).toBe(true);
    expect(await camera.setTorch(true)).toEqual({ success: true, value: true });
    expect(track.applied).toEqual([{ advanced: [{ torch: true }] }]);
    track.applyError = named('NotSupportedError');
    expect(await camera.setTorch(false)).toMatchObject({
      error: { code: 'camera-unsupported' },
    });
  });
});

describe('exposure', () => {
  it('is what the browser tells about the running camera, in milliseconds', async () => {
    const { camera, fake } = setUp();
    expect(camera.exposure()).toEqual({});
    await camera.start();
    expect(camera.exposure()).toEqual({});
    fake.streams[0].track.settings = { iso: 800, exposureTime: 333 };
    expect(camera.exposure()).toEqual({ iso: 800, exposureTime: 33.3 });
  });
});
