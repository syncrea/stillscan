import type { Frame } from '@stillscan/core';
import { createCamera, type Camera } from './camera';
import { browserEnvironment, type CameraEnvironment } from './environment';

// Chromium runs with a fake camera, see vitest.browser.config.mts. It proves
// the wiring to the browser, not how a phone behaves.
const hasFakeCamera = navigator.userAgent.includes('Chrome');

/** The real browser, counting every picture it makes and closes. */
const countingEnvironment = () => {
  const pictures = { made: 0, closed: 0 };
  const count = <T extends { close(): void }>(picture: T): T => {
    pictures.made++;
    const close = picture.close.bind(picture);
    picture.close = () => {
      pictures.closed++;
      close();
    };
    return picture;
  };
  const real = browserEnvironment();
  const environment: CameraEnvironment = {
    ...real,
    createVideoFrame: (video) => count(real.createVideoFrame(video)),
    createBitmap: async (video, crop) =>
      count(await real.createBitmap(video, crop)),
  };
  return { environment, pictures };
};

const until = async (isTrue: () => boolean): Promise<void> => {
  await vi.waitFor(() => expect(isTrue()).toBe(true), { timeout: 15_000 });
};

describe.runIf(hasFakeCamera)('with a fake camera', () => {
  let video: HTMLVideoElement;
  let camera: Camera;
  let pictures: { made: number; closed: number };

  beforeEach(() => {
    video = document.createElement('video');
    document.body.append(video);
    const counting = countingEnvironment();
    pictures = counting.pictures;
    camera = createCamera({ video, environment: counting.environment });
  });

  afterEach(() => {
    camera.stop();
    video.remove();
  });

  it('delivers more live frames than a camera has buffers, and leaks none', async () => {
    const started = await camera.start();
    expect(started).toMatchObject({
      success: true,
      value: { size: { width: video.videoWidth, height: video.videoHeight } },
    });
    const timestamps: number[] = [];
    const stop = camera.watch({
      onFrame: (frame) => {
        expect(frame.width).toBe(video.videoWidth);
        timestamps.push(frame.timestamp);
        frame.close();
      },
    });
    await until(() => timestamps.length >= 60);
    stop();
    expect(timestamps).toEqual([...timestamps].sort((a, b) => a - b));
    expect(pictures.made).toBe(timestamps.length);
    expect(pictures.closed).toBe(pictures.made);
  });

  it('collects a cropped burst while the live picture goes on', async () => {
    await camera.start();
    let live = 0;
    camera.watch({
      onFrame: (frame) => {
        live++;
        frame.close();
      },
    });
    const frames: Frame[] = [];
    const result = await camera.burst({
      count: 15,
      crop: { x: 100, y: 50, width: 640, height: 480 },
      onFrame: (frame) => void frames.push(frame),
    });
    expect(result).toEqual({ success: true, value: 15 });
    expect(new Set(frames.map(({ timestamp }) => timestamp)).size).toBe(15);
    expect(
      frames.every(({ width, height }) => width === 640 && height === 480),
    ).toBe(true);
    expect(live).toBeGreaterThan(0);
    frames.forEach((frame) => frame.close());
    camera.stop();
    expect(pictures.closed).toBe(pictures.made);
  });

  it('switches cameras under a running consumer', async () => {
    await camera.start();
    const devices = await camera.listDevices();
    expect(devices).toHaveLength(2);
    let live = 0;
    camera.watch({
      onFrame: (frame) => {
        live++;
        frame.close();
      },
    });
    await until(() => live > 0);
    const first = video.srcObject as MediaStream;
    expect(await camera.switchTo(devices[1].deviceId)).toMatchObject({
      success: true,
      value: { deviceId: devices[1].deviceId },
    });
    expect(first.getVideoTracks()[0].readyState).toBe('ended');
    const before = live;
    await until(() => live > before + 3);
    camera.stop();
    expect(video.srcObject).toBeNull();
    expect(pictures.closed).toBe(pictures.made);
  });

  it('says so when the chosen camera does not exist', async () => {
    expect(await camera.start('no-such-camera')).toMatchObject({
      error: { code: 'camera-not-found' },
    });
  });

  it('survives a stop and a second start in the middle of a start', async () => {
    const first = camera.start();
    camera.stop();
    const second = camera.start();
    const third = camera.start();
    expect(await first).toMatchObject({ error: { code: 'aborted' } });
    expect(await second).toMatchObject({ error: { code: 'aborted' } });
    expect(await third).toMatchObject({ success: true });
    expect(camera.isRunning).toBe(true);
  });
});

describe.runIf(!hasFakeCamera)('without a camera', () => {
  it('fails with a code instead of an exception', async () => {
    const camera = createCamera({ video: document.createElement('video') });
    const result = await camera.start();
    expect(result.success).toBe(false);
    expect(camera.isRunning).toBe(false);
  });
});
