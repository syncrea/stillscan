import { createFrame, type Frame } from '@stillscan/core';
import { createNewestFirst } from './newest-first';

const frameAt = (timestamp: number): Frame =>
  createFrame(
    {
      type: 'pixels',
      pixels: {
        format: 'rgba8',
        width: 1,
        height: 1,
        data: new Uint8ClampedArray(4),
      },
    },
    { timestamp },
  );

const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve));

describe('createNewestFirst', () => {
  const setUp = () => {
    const started: number[] = [];
    const results: number[] = [];
    const errors: unknown[] = [];
    let finish: (error?: Error) => void = () => undefined;
    const newest = createNewestFirst<number>({
      run: (frame) => {
        started.push(frame.timestamp);
        frame.close();
        return new Promise((resolve, reject) => {
          finish = (error) =>
            error ? reject(error) : resolve(frame.timestamp);
        });
      },
      onResult: (result) => results.push(result),
      onError: (error) => errors.push(error),
    });
    return {
      newest,
      started,
      results,
      errors,
      finish: async (error?: Error) => {
        finish(error);
        await settle();
      },
    };
  };

  it('skips and closes everything but the newest waiting frame', async () => {
    const { newest, started, results, finish } = setUp();
    const frames = [1, 2, 3, 4].map(frameAt);
    frames.forEach(newest.offer);
    expect(started).toEqual([1]);
    expect(frames.map((frame) => frame.isClosed)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    await finish();
    expect(started).toEqual([1, 4]);
    await finish();
    expect(results).toEqual([1, 4]);
    expect(newest.isIdle()).toBe(true);
  });

  it('keeps going after an error', async () => {
    const { newest, results, errors, finish } = setUp();
    newest.offer(frameAt(1));
    newest.offer(frameAt(2));
    await finish(new Error('a bug'));
    await finish();
    expect(errors).toHaveLength(1);
    expect(results).toEqual([2]);
  });

  it('closes what is left and reports nothing after stop', async () => {
    const { newest, started, results, finish } = setUp();
    const [waiting, late] = [frameAt(2), frameAt(3)];
    newest.offer(frameAt(1));
    newest.offer(waiting);
    newest.stop();
    newest.offer(late);
    await finish();
    expect([waiting.isClosed, late.isClosed]).toEqual([true, true]);
    expect(started).toEqual([1]);
    expect(results).toEqual([]);
  });
});
