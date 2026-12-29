import type { Frame } from '@stillscan/core';
import type { CameraEnvironment } from './environment';
import { createFakeEnvironment, FakeVideo } from './fakes.testing';
import type { BurstOptions } from './picture-source';
import { createTurnFinder } from './turn-finder';
import { createVideoSource, fitCrop } from './video-source';

const setUp = (
  overrides: Partial<CameraEnvironment> = {},
  onMissing?: (milliseconds: number) => void,
) => {
  const video = new FakeVideo();
  video.resize({ width: 400, height: 300 });
  const fake = createFakeEnvironment(overrides);
  const state: { run: AbortController | undefined } = {
    run: new AbortController(),
  };
  const source = createVideoSource({
    video: video.asElement(),
    environment: fake.environment,
    currentRun: () => state.run?.signal,
    turns: createTurnFinder(fake.environment),
    ...(onMissing && { onMissing }),
  });
  const frames: Frame[] = [];
  const burst = (options: Partial<BurstOptions> = {}) =>
    source.burst({
      count: 3,
      onFrame: (frame) => void frames.push(frame),
      ...options,
    });
  return { video, fake, state, source, frames, burst };
};

describe('watch', () => {
  it('hands out a frame per picture, but makes none while the consumer is busy', async () => {
    const { video, fake, source } = setUp();
    let isReady = true;
    const timestamps: number[] = [];
    const stop = source.watch({
      isReady: () => isReady,
      onFrame: (frame) => {
        timestamps.push(frame.timestamp);
        frame.close();
      },
    });
    await video.show();
    isReady = false;
    await video.show();
    isReady = true;
    await video.show();
    stop();
    await video.show();
    expect(timestamps).toEqual([40, 120]);
    expect(fake.pictures).toEqual({ made: 2, closed: 2 });
  });

  it('skips a picture that the browser does not have after all', async () => {
    const missing: number[] = [];
    let hasPicture = false;
    const { video, source, fake } = setUp(
      {
        createVideoFrame: (element) => {
          if (!hasPicture) {
            throw new DOMException('no video frame', 'InvalidStateError');
          }
          return createFakeEnvironment().environment.createVideoFrame(element);
        },
      },
      (milliseconds) => missing.push(milliseconds),
    );
    const frames: Frame[] = [];
    source.watch({ onFrame: (frame) => frames.push(frame) });
    await video.show();
    await video.show();
    expect(frames).toHaveLength(0);
    expect(missing).toHaveLength(2);
    expect(missing[0]).toBeCloseTo(0);
    hasPicture = true;
    await video.show();
    expect(frames).toHaveLength(1);
    expect(fake.pictures.made).toBe(0);
  });

  it('never goes back in time, also when the camera counts from 0 again', async () => {
    const { video, source } = setUp();
    const times: number[] = [];
    source.watch({
      onFrame: (frame) => {
        times.push(frame.timestamp);
        frame.close();
      },
    });
    await video.show();
    await video.show();
    video.rewind();
    await video.show();
    await video.show();
    expect(times).toHaveLength(4);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times[3] - times[2]).toBeCloseTo(40);
  });

  it('counts the time itself when the browser tells 0 for every picture', async () => {
    const { video, source, frames, burst } = setUp();
    video.isTimeless = true;
    const now = vi.spyOn(performance, 'now');
    const showAt = async (time: number): Promise<void> => {
      now.mockReturnValue(time);
      await video.show();
    };
    const stop = source.watch({ onFrame: (frame) => frames.push(frame) });
    await showAt(1000);
    await showAt(1033);
    await showAt(1066);
    stop();
    const taken = burst({ count: 2 });
    await showAt(1100);
    await showAt(1133);
    await taken;
    now.mockRestore();
    expect(frames.map(({ timestamp }) => timestamp)).toEqual([
      0, 33, 66, 100, 133,
    ]);
    frames.forEach((frame) => frame.close());
  });

  it('waits through a stopped camera and goes on afterwards', async () => {
    const { video, state, source, frames } = setUp();
    const { run } = state;
    source.watch({ onFrame: (frame) => frames.push(frame) });
    state.run = undefined;
    await video.show();
    expect(frames).toHaveLength(0);
    state.run = run;
    await video.show();
    expect(frames).toHaveLength(1);
  });

  it('has one consumer at a time', () => {
    const { source } = setUp();
    const onFrame = (frame: Frame): void => frame.close();
    const stop = source.watch({ onFrame });
    expect(() => source.watch({ onFrame })).toThrow(/consumer/);
    stop();
    source.watch({ onFrame });
    // A late second call must not free the place of the next consumer.
    stop();
    expect(() => source.watch({ onFrame })).toThrow(/consumer/);
  });
});

describe('burst', () => {
  it('delivers consecutive crops that know where they come from', async () => {
    const { video, frames, burst } = setUp();
    const result = burst({
      crop: { x: 10.6, y: -5, width: 100, height: 50 },
    });
    for (let i = 0; i < 5; i++) {
      await video.show();
    }
    expect(await result).toEqual({ success: true, value: 3 });
    expect(frames).toHaveLength(3);
    expect(frames[0]).toMatchObject({
      width: 101,
      height: 45,
      timestamp: 40,
      origin: {
        offset: { x: 10, y: 0 },
        fullSize: { width: 400, height: 300 },
      },
    });
    expect(video.callbacks.size).toBe(0);
  });

  it('takes no picture while the receiver is busy', async () => {
    const { video, fake, burst } = setUp();
    let release: () => void = () => undefined;
    const result = burst({
      count: 2,
      onFrame: (frame) => {
        frame.close();
        return new Promise((resolve) => (release = resolve));
      },
    });
    await video.show();
    await video.show();
    expect(fake.pictures.made).toBe(1);
    release();
    await video.show();
    await video.show();
    release();
    expect(await result).toEqual({ success: true, value: 2 });
    expect(fake.pictures).toEqual({ made: 2, closed: 2 });
  });

  it('closes a copy that finishes after the abort', async () => {
    const { video, fake, frames, burst } = setUp();
    let copied: () => void = () => undefined;
    fake.copy = () => new Promise((resolve) => (copied = resolve));
    const controller = new AbortController();
    const result = burst({ signal: controller.signal });
    await video.show();
    controller.abort();
    expect(await result).toMatchObject({ error: { code: 'aborted' } });
    copied();
    await video.show();
    expect(frames).toHaveLength(0);
    expect(fake.pictures).toEqual({ made: 1, closed: 1 });
  });

  it.each([
    ['camera-ended', 'camera-ended'],
    ['aborted', 'aborted'],
  ])('ends with the camera (%s)', async (reason, code) => {
    const { state, burst } = setUp();
    const result = burst();
    state.run?.abort(reason);
    expect(await result).toMatchObject({ error: { code } });
  });

  it('fails when the phone is turned, a copy fails or the crop is outside', async () => {
    const { video, fake, burst } = setUp();
    const failure = { error: { code: 'capture-failed' } };
    const turned = burst();
    await video.show();
    video.resize({ width: 300, height: 400 });
    await video.show();
    expect(await turned).toMatchObject(failure);
    fake.copy = () => Promise.reject(new Error('no memory'));
    const broken = burst();
    await video.show();
    expect(await broken).toMatchObject(failure);
    const crop = { x: 900, y: 0, width: 10, height: 10 };
    expect(await burst({ crop })).toMatchObject(failure);
  });

  it('gives up when no picture comes', async () => {
    vi.useFakeTimers();
    try {
      const { burst } = setUp();
      const result = burst();
      await vi.advanceTimersByTimeAsync(3000);
      expect(await result).toMatchObject({ error: { code: 'capture-failed' } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not start without a running camera or after an abort', async () => {
    const { state, burst } = setUp();
    expect(await burst({ signal: AbortSignal.abort() })).toMatchObject({
      error: { code: 'aborted' },
    });
    state.run = undefined;
    expect(await burst()).toMatchObject({ error: { code: 'not-running' } });
  });

  it('passes on what the receiver throws', async () => {
    const { video, burst } = setUp();
    const result = burst({
      onFrame: (frame) => {
        frame.close();
        throw new Error('a bug');
      },
    });
    const outcome = expect(result).rejects.toThrow('a bug');
    await video.show();
    await outcome;
  });
});

describe('fitCrop', () => {
  it('rounds outwards and stays inside the picture', () => {
    const size = { width: 100, height: 100 };
    expect(
      fitCrop({ x: 10.4, y: 90.5, width: 20.2, height: 50 }, size),
    ).toEqual({ x: 10, y: 90, width: 21, height: 10 });
    expect(
      fitCrop({ x: 100, y: 0, width: 5, height: 5 }, size),
    ).toBeUndefined();
  });
});
