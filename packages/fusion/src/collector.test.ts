import {
  fail,
  IDENTITY_HOMOGRAPHY,
  quadFromPoints,
  succeed,
  type CaptureResult,
  type Frame,
  type FrameStack,
  type Quad,
} from '@stillscan/core';
import {
  createCollector,
  type Collector,
  type CollectorOptions,
  type CollectorState,
} from './collector';
import { notAborted, paintFrame } from './frames.testing';

/** Every copy the collector made for itself. */
const copies = vi.hoisted((): Frame[] => []);
vi.mock(import('./crop'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    cropFrame: async (...args) => {
      const copy = await original.cropFrame(...args);
      copies.push(copy);
      return copy;
    },
  };
});

const SIZE = 160;
const FRAME_BYTES = SIZE * SIZE * 4;

/** Stripes with full contrast, or with less. The timestamp serves as sharpness for the fake score below. */
const stripes = (timestamp: number, contrast = 200): Frame =>
  paintFrame(
    SIZE,
    SIZE,
    (x) => {
      const value = 120 + ((x >> 3) % 2 ? contrast : -contrast) / 2;
      return [value, value, value];
    },
    timestamp,
  );

/** A stack that only counts. Its noise starts at 1 and falls like that of a real one. */
const createFakeStack = (
  added: number[] = [],
  overrides: Partial<FrameStack> = {},
): FrameStack => {
  let frameCount = 1;
  return {
    add: async ({ frame }) => {
      added.push(frame.timestamp);
      frameCount++;
      return succeed({
        frameCount,
        noise: 1 / Math.sqrt(frameCount),
        sharpness: 1,
        isSettled: true,
      });
    },
    read: async () => succeed(stripes(-1)),
    close: () => undefined,
    ...overrides,
  };
};

type StageOverrides = Partial<CollectorOptions['stages']>;

interface Scene {
  readonly collector: Collector;
  /** Offers a frame with this sharpness and waits until nothing happens any more. */
  readonly offer: (sharpness: number, quad?: Quad) => Promise<void>;
  /** Sharpness of the frames the collector still holds. */
  readonly open: () => readonly number[];
  /** Every frame it looked at. */
  readonly held: readonly Frame[];
  /** What each stack was made of, the reference first. */
  readonly stacks: readonly (readonly number[])[];
  readonly states: readonly CollectorState[];
  readonly problems: readonly string[];
}

const createScene = (
  settings: CollectorOptions['settings'] = {},
  overrides: StageOverrides = {},
  isPlausible?: CollectorOptions['isPlausible'],
  sparing?: CollectorOptions['sparing'],
): Scene => {
  copies.splice(0);
  const held: Frame[] = [];
  const stacks: number[][] = [];
  const states: CollectorState[] = [];
  const problems: string[] = [];
  const collector = createCollector({
    settings: {
      noiseTarget: 0.5,
      timeLimit: 0,
      noisyTimeLimit: settings.timeLimit ?? 0,
      ...settings,
    },
    stages: {
      align: async ({ frames }) =>
        succeed(
          frames.map(() => ({
            aligned: true,
            referenceToFrame: IDENTITY_HOMOGRAPHY,
            residual: 0,
          })),
        ),
      fuse: async ({ reference }) => {
        const added = [reference.timestamp];
        stacks.push(added);
        return succeed(createFakeStack(added));
      },
      ...overrides,
      score: async (input, context) => {
        held.push(input.frame);
        return overrides.score
          ? overrides.score(input, context)
          : succeed({ sharpness: input.frame.timestamp, brightness: 0.5 });
      },
    },
    ...(isPlausible && { isPlausible }),
    ...(sparing && { sparing }),
    onState: (state) => states.push(state),
    onProblem: ({ step }) => problems.push(step),
  });
  return {
    collector,
    offer: async (sharpness, quad) => {
      collector.offer(stripes(sharpness), quad);
      await settle();
    },
    open: () =>
      [...held, ...copies]
        .filter(({ isClosed }) => !isClosed)
        .map(({ timestamp }) => timestamp),
    held,
    stacks,
    states,
    problems,
  };
};

/** Long enough for all the fake stages, which take no time. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setTimeout(resolve));
  }
};

const finish = async ({ collector }: Scene): Promise<CaptureResult> => {
  const result = await collector.finish(notAborted());
  if (!result.success) {
    throw new Error(result.error.code);
  }
  return result.value;
};

const offerAll = async (
  { offer }: Scene,
  ...sharpness: readonly number[]
): Promise<void> => {
  for (const value of sharpness) {
    await offer(value);
  }
};

/** The usual fake score, which also measured this noise. */
const scoreWithNoise =
  (noise: number): NonNullable<StageOverrides['score']> =>
  async ({ frame }) =>
    succeed({ sharpness: frame.timestamp, brightness: 0.5, noise });

const noAlignment: StageOverrides = {
  align: async ({ frames }) => succeed(frames.map(() => ({ aligned: false }))),
};

describe('createCollector', () => {
  it('drops a frame that cannot be a picture, however sharp it seems', async () => {
    const scene = createScene(
      { strategy: 'sharpest' },
      {},
      ({ sharpness }) => sharpness < 50,
    );
    await offerAll(scene, 99, 5, 98);
    expect(scene.problems).toEqual(['score', 'score']);
    const { frame } = await finish(scene);
    expect(frame.timestamp).toBe(5);
    frame.close();
    expect(scene.open()).toEqual([]);
  });

  it('stacks good frames until the target is reached, then finishes at once', async () => {
    const scene = createScene({ timeLimit: 60_000 });
    // 6 is too blurry next to 10. The noise is 1/2 with four frames.
    await offerAll(scene, 10, 9.5, 6, 9.8, 9.7);
    // Good enough, but a sharper one could still come: eight are looked at.
    expect(scene.states[scene.states.length - 1].progress).toBeLessThan(1);
    await offerAll(scene, 6, 6, 6, 9.9);
    expect(scene.stacks).toEqual([[10, 9.5, 9.8, 9.7]]);
    const progress = scene.states.map((state) => state.progress);
    expect(progress[progress.length - 1]).toBe(1);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));

    const { frame, origin } = await finish(scene);
    expect(frame.timestamp).toBe(-1);
    expect(origin).toEqual({
      strategy: 'stacked',
      frameCount: 4,
      stopReason: 'target-reached',
      noise: 0.5,
    });
    expect(scene.held).toHaveLength(9);
    expect(scene.open()).toEqual([]);
  });

  it('waits for missing frames, and no longer than allowed', async () => {
    const waiting = createScene({ timeLimit: 60_000 });
    await offerAll(waiting, 10, 9.9);
    const pending = finish(waiting);
    await offerAll(waiting, 9.8, 9.7, 6, 6, 6, 6);
    expect((await pending).origin).toMatchObject({
      frameCount: 4,
      stopReason: 'target-reached',
    });

    const late = createScene({ timeLimit: 30 });
    await offerAll(late, 10, 9.9, 9.8);
    expect((await finish(late)).origin).toMatchObject({
      strategy: 'stacked',
      frameCount: 3,
      stopReason: 'time-up',
    });
  });

  it('takes the sharpest frame at once when one frame has little noise', async () => {
    const unexpected = (): never => {
      throw new Error('should not run');
    };
    const scene = createScene(
      { noiseTarget: 0.01, timeLimit: 60_000 },
      { align: unexpected, fuse: unexpected, score: scoreWithNoise(0.004) },
    );
    await offerAll(scene, 9, 10, 8);
    expect(scene.states.at(-1)).toMatchObject({
      isReady: true,
      isNoisy: false,
    });
    // Before the shutter it goes on looking for a sharper one.
    expect(scene.states.at(-1)?.progress).toBeLessThan(1);
    const { frame, origin } = await finish(scene);
    expect(frame.timestamp).toBe(10);
    expect(origin).toEqual({
      strategy: 'sharpest',
      frameCount: 1,
      stopReason: 'target-reached',
      reason: 'low-noise',
      noise: 0.004,
    });
    expect(scene.open()).toEqual([10]);
  });

  it('goes on looking when memory allows only two frames, as with a page that fills 3072 x 4080', async () => {
    // The scores of a phone that came to rest. The third frame used to fill
    // the memory next to the second, and 48 frames after it were never looked at.
    const scene = createScene(
      { noiseTarget: 0.012, memoryLimit: 6 * FRAME_BYTES },
      { score: scoreWithNoise(0.0033) },
    );
    await offerAll(scene, 0.0161, 0.0273, 0.0309, 0.045, 0.052);
    expect(scene.held.length).toBe(5);
    expect((await finish(scene)).frame.timestamp).toBe(0.052);
    expect(scene.open()).toEqual([0.052]);
  });

  /** Frames with little noise, given as sharpness and blur. */
  const createMovingScene = (
    looks: readonly (readonly [sharpness: number, blur?: number])[],
    settings: CollectorOptions['settings'] = {},
    noise = 0.004,
  ): Scene => {
    const blurs = new Map<number, number | undefined>(
      looks.map(([sharpness, blur]) => [sharpness, blur]),
    );
    return createScene(
      { noiseTarget: 0.01, ...settings },
      {
        score: async ({ frame: { timestamp } }) => {
          const blur = blurs.get(timestamp);
          return succeed({
            sharpness: timestamp,
            brightness: 0.5,
            noise,
            ...(blur !== undefined && { blur }),
          });
        },
      },
    );
  };
  const [RESTING, MOVING] = [0.0004, 0.003];

  it('waits for the page to rest, and then goes by the sharpness', async () => {
    const looks = [[10], [11, MOVING], [12, RESTING]] as const;
    const scene = createMovingScene(looks, { timeLimit: 60_000 });
    await offerAll(scene, 10, 11);
    expect(scene.states.map(({ isMoving }) => isMoving)).toEqual([true, true]);
    const pending = finish(scene);
    await scene.offer(12);
    const { frame, origin } = await pending;
    expect(frame.timestamp).toBe(12);
    expect(origin).toMatchObject({ stopReason: 'target-reached' });
    expect(origin).not.toHaveProperty('isLikelyBlurred');
    expect(scene.open()).toEqual([12]);
  });

  it('takes the sharpest frame of a page that never rests, and says so', async () => {
    const looks = [[10], [12, MOVING], [11, MOVING]] as const;
    const scene = createMovingScene(looks, { timeLimit: 30 });
    await offerAll(scene, 10, 12, 11);
    const { frame, origin } = await finish(scene);
    expect(frame.timestamp).toBe(12);
    expect(origin).toMatchObject({
      stopReason: 'time-up',
      isLikelyBlurred: true,
    });
  });

  it('trusts a frame that is sharper than one of the page at rest, however fast it moved', async () => {
    const looks = [[10], [20, MOVING], [9, RESTING]] as const;
    const scene = createMovingScene(looks);
    await offerAll(scene, 10, 20, 9);
    expect(scene.states.at(-1)?.isMoving).toBe(false);
    const { frame, origin } = await finish(scene);
    expect(frame.timestamp).toBe(20);
    expect(origin).not.toHaveProperty('isLikelyBlurred');
  });

  it('follows the page: a newer frame wins when it is nearly as sharp', async () => {
    const looks = [10, 9.8, 9.6, 9.4, 9.2].map(
      (sharpness) => [sharpness, RESTING] as const,
    );
    const scene = createMovingScene(looks);
    await offerAll(scene, 10, 9.8, 9.6, 9.4, 9.2);
    // Nearly as sharp as the best of all, not as the one before.
    expect((await finish(scene)).frame.timestamp).toBe(9.6);
  });

  it('does not stay with a picture from another place', async () => {
    const at = (x: number): Quad =>
      quadFromPoints([
        { x, y: 10 },
        { x: x + 100, y: 10 },
        { x: x + 100, y: 110 },
        { x, y: 110 },
      ]);
    const looks = [
      [10],
      [9.9, RESTING],
      [8.5, MOVING],
      [5, RESTING],
      [8, RESTING],
    ] as const;
    const scene = createMovingScene(looks);
    await scene.offer(10, at(10));
    await scene.offer(9.9, at(10));
    // Still on its way, and less sharp for it.
    await scene.offer(8.5, at(20));
    expect(scene.open()).toEqual([9.9]);
    // Too blurry to replace it, but the page is not there any more.
    await scene.offer(5, at(30));
    expect(scene.states.at(-1)?.isMoving).toBe(true);
    await scene.offer(8, at(30));
    expect(scene.states.at(-1)?.isMoving).toBe(false);
    expect((await finish(scene)).frame.timestamp).toBe(8);
  });

  it('does not end a stack before the page rests', async () => {
    const looks = [
      [10, MOVING],
      [10.1, MOVING],
      [10.2, MOVING],
      [10.3, RESTING],
    ] as const;
    const scene = createMovingScene(looks, { noisyTimeLimit: 60_000 }, 0.017);
    await offerAll(scene, 10, 10.1, 10.2);
    expect(scene.states.at(-1)?.isReady).toBe(false);
    await scene.offer(10.3);
    expect(scene.states.at(-1)?.isMoving).toBe(false);
    expect((await finish(scene)).origin).not.toHaveProperty('isLikelyBlurred');
  });

  it('merges as many frames as the measured noise needs, and counts those at hand', async () => {
    let frameCount = 1;
    const scene = createScene(
      { noiseTarget: 0.01, timeLimit: 10, noisyTimeLimit: 60_000 },
      {
        score: scoreWithNoise(0.0199),
        fuse: async () =>
          succeed(
            createFakeStack([], {
              add: async () => {
                frameCount++;
                return succeed({
                  frameCount,
                  noise: 0.0199 / Math.sqrt(frameCount),
                  sharpness: 1,
                  isSettled: true,
                });
              },
            }),
          ),
      },
    );
    await offerAll(scene, 10, 9.9);
    expect(scene.states.at(-1)).toMatchObject({
      isReady: false,
      isNoisy: true,
    });
    const taken = vi.fn();
    const pending = scene.collector.finish(notAborted(), { onTaken: taken });
    // Longer than a clean picture may take.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(taken).not.toHaveBeenCalled();
    await offerAll(scene, 9.8, 9.7);
    const result = await pending;
    expect(taken).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      value: { origin: { frameCount: 4, stopReason: 'target-reached' } },
    });
  });

  it.each([
    [0.045, 1, 'low-noise'],
    [0.08, 4, undefined],
  ] as const)(
    'where merging is slow, makes of frames with a noise of %f a picture of %i',
    async (noise, frameCount, reason) => {
      const scene = createScene(
        { noiseTarget: 0.012, timeLimit: 10, noisyTimeLimit: 60_000 },
        {
          score: async ({ frame }) =>
            succeed({ sharpness: frame.timestamp, brightness: 0.5, noise }),
        },
        undefined,
        { mergeFrom: 0.055, enoughFrames: 4 },
      );
      await scene.offer(10);
      const finished = scene.collector.finish(notAborted());
      for (let i = 0; i < 5; i++) {
        await scene.offer(10);
      }
      const result = await finished;
      expect(result.success && result.value.origin).toMatchObject({
        frameCount,
        ...(reason && { reason }),
      });
      expect(scene.states.at(-1)?.singleNoise).toBe(noise);
      if (result.success) {
        result.value.frame.close();
      }
    },
  );

  it('lets the person move before it merges what is at hand and reads the picture', async () => {
    const events: string[] = [];
    const releases: (() => void)[] = [];
    const scene = createScene(
      { noiseTarget: 0.6, timeLimit: 60_000 },
      {
        align: async ({ frames }) => {
          events.push('align');
          await new Promise<void>((resolve) => releases.push(resolve));
          return succeed(
            frames.map(() => ({
              aligned: true,
              referenceToFrame: IDENTITY_HOMOGRAPHY,
              residual: 0,
            })),
          );
        },
        score: scoreWithNoise(1),
        fuse: async () =>
          succeed(
            createFakeStack([], {
              read: async () => {
                events.push('read');
                return succeed(stripes(-1));
              },
            }),
          ),
      },
    );
    // The second one is being aligned, the third one waits.
    await offerAll(scene, 10, 9.9, 9.8);
    const pending = scene.collector.finish(notAborted(), {
      onTaken: () => events.push('taken'),
    });
    await settle();
    expect(events).toEqual(['align', 'taken']);
    const late = stripes(11);
    scene.collector.offer(late);
    expect(late.isClosed).toBe(true);
    releases[0]();
    await settle();
    releases[1]();
    expect(await pending).toMatchObject({
      value: { origin: { strategy: 'stacked', frameCount: 3 } },
    });
    expect(events).toEqual(['align', 'taken', 'align', 'read']);
  });

  it('does not wait for a stack that this device cannot make in time', async () => {
    const slow = (time: number): Promise<void> =>
      new Promise((resolve) => setTimeout(resolve, time));
    const score = scoreWithNoise(1);
    const scene = createScene(
      { timeLimit: 200, noisyTimeLimit: 200 },
      {
        score: async (input, context) => {
          await slow(250);
          return score(input, context);
        },
      },
    );
    await scene.collector.offer(stripes(10));
    const start = performance.now();
    expect((await finish(scene)).origin).toMatchObject({
      strategy: 'sharpest',
      stopReason: 'out-of-reach',
      reason: 'too-few-sharp',
    });
    expect(performance.now() - start).toBeLessThan(100);
  });

  it('ends in time when a timer fires early and no more frames come', async () => {
    const scene = createScene({ timeLimit: 60 });
    await offerAll(scene, 10, 9.9, 9.8);
    const { setTimeout: realSetTimeout } = globalThis;
    const early = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((run: () => void, delay = 0) =>
        realSetTimeout(run, delay / 2)) as typeof setTimeout);
    try {
      expect((await finish(scene)).origin).toMatchObject({
        stopReason: 'time-up',
      });
    } finally {
      early.mockRestore();
    }
  });

  it('stops when more frames hardly help, and not while frames disagree', async () => {
    const endless = createScene({ noiseTarget: 0 });
    await offerAll(endless, ...Array.from({ length: 30 }, () => 10));
    expect(endless.stacks[0]).toHaveLength(25);
    expect((await finish(endless)).origin).toMatchObject({
      stopReason: 'no-gain',
    });

    const unsettled = createScene(
      {},
      {
        fuse: async () =>
          succeed(
            createFakeStack([], {
              add: async () =>
                succeed({
                  frameCount: 5,
                  noise: 0,
                  sharpness: 1,
                  isSettled: false,
                }),
            }),
          ),
      },
    );
    await offerAll(unsettled, ...Array.from({ length: 8 }, () => 10));
    expect(unsettled.states[unsettled.states.length - 1].progress).toBe(0.99);
    expect((await finish(unsettled)).origin).toMatchObject({
      stopReason: 'time-up',
    });
  });

  it('starts again from a much sharper frame, but not forever', async () => {
    const scene = createScene({ noiseTarget: 0.01 });
    await offerAll(scene, 10, 9.5, 11.5, 11);
    // The earlier frames go in again if they are still sharp enough.
    expect(scene.stacks).toEqual([
      [10, 9.5],
      [11.5, 10, 11],
    ]);
    await offerAll(scene, 14, 18, 24, 31);
    expect(scene.stacks.map(([reference]) => reference)).toEqual([
      10, 11.5, 14, 18,
    ]);
    // The last ones could still be stacked, and are the sharpest to fall back to.
    expect(scene.open()).toContain(31);
    scene.collector.discard();
    expect(scene.open()).toEqual([]);
  });

  it('keeps a finished picture unless a much sharper frame comes', async () => {
    const scene = createScene();
    await offerAll(scene, 10, 10, 10, 10, 10, 10, 10, 10, 10.5);
    expect(scene.stacks).toHaveLength(1);
    await scene.offer(12);
    expect(scene.stacks).toHaveLength(2);
    expect(scene.states[scene.states.length - 1].progress).toBeLessThan(1);
    scene.collector.discard();
  });

  it('returns the sharpest frame when stacking is not possible or not worth it', async () => {
    const failing = (overrides: Partial<FrameStack>): StageOverrides => ({
      fuse: async () => succeed(createFakeStack([], overrides)),
    });
    const cases: readonly (readonly [string, StageOverrides, number[]])[] = [
      ['too-few-sharp', {}, [10, 2, 3, 9.9]],
      ['too-few-aligned', noAlignment, [10, 9.7]],
      [
        'less-sharp',
        failing({ read: async () => succeed(stripes(-1, 80)) }),
        [10, 9, 9.5],
      ],
      [
        'stacking-failed',
        failing({ read: async () => fail('graphics-lost') }),
        [10, 9, 9],
      ],
      [
        'stacking-failed',
        { fuse: () => Promise.reject(new Error('a bug')) },
        [10, 9, 9],
      ],
    ];
    for (const [reason, overrides, sharpness] of cases) {
      const scene = createScene({}, overrides);
      await offerAll(scene, ...sharpness);
      const { frame, origin } = await finish(scene);
      expect(origin).toMatchObject({
        strategy: 'sharpest',
        frameCount: 1,
        reason,
      });
      expect(frame.timestamp).toBe(10);
      expect(scene.open()).toEqual([10]);
      expect(scene.problems).toHaveLength(reason === 'stacking-failed' ? 1 : 0);
    }
  });

  it('accepts more blur when it takes away a lot of noise', async () => {
    // Between the two limits: half as sharp would be too little, this is not.
    const strategyAt = async (frameNoise: number): Promise<string> => {
      let frameCount = 1;
      const scene = createScene(
        {},
        {
          fuse: async () =>
            succeed(
              createFakeStack([], {
                read: async () => succeed(stripes(-1, 110)),
                add: async () => {
                  frameCount++;
                  return succeed({
                    frameCount,
                    noise: frameNoise / Math.sqrt(frameCount),
                    sharpness: 1,
                    isSettled: true,
                  });
                },
              }),
            ),
        },
      );
      await offerAll(scene, 10, 10, 10, 10);
      return (await finish(scene)).origin.strategy;
    };
    expect(await strategyAt(0.05)).toBe('stacked');
    expect(await strategyAt(0.004)).toBe('sharpest');
  });

  it('builds the stack again after losing the GPU', async () => {
    let isLost = true;
    const stacks: number[][] = [];
    const scene = createScene(
      {},
      {
        fuse: async ({ reference }) => {
          const added = [reference.timestamp];
          stacks.push(added);
          const working = createFakeStack(added);
          return succeed({
            ...working,
            add: async (input, context) => {
              if (stacks[0].length === 2 && isLost) {
                isLost = false;
                return fail('graphics-lost');
              }
              return working.add(input, context);
            },
          });
        },
      },
    );
    await offerAll(scene, 10, 9.9, 9.8, 9.7);
    expect(stacks).toEqual([
      [10, 9.9],
      [10, 9.9, 9.8, 9.7],
    ]);
    expect(scene.problems).toEqual(['fuse']);
    expect((await finish(scene)).origin).toMatchObject({ frameCount: 4 });
  });

  it('gives up a reference that two frames do not fit to, and keeps those two', async () => {
    const scene = createScene(
      {},
      {
        // Only the first frame shows something else.
        align: async ({ reference, frames }) =>
          succeed(
            frames.map(({ timestamp }) =>
              reference.timestamp === 10 || timestamp === 10
                ? { aligned: false }
                : {
                    aligned: true,
                    referenceToFrame: IDENTITY_HOMOGRAPHY,
                    residual: 0,
                  },
            ),
          ),
      },
    );
    await offerAll(scene, 10, 9.9, 9.8, 9.7, 9.6, 9.5, 9.4);
    expect(scene.stacks).toEqual([[10], [9.8, 9.9, 9.7, 9.6, 9.5, 9.4]]);
    scene.collector.discard();
  });

  it('merges on a phone where the first frame is from before the page came to rest', async () => {
    // The first capture that a phone wanted to merge, with its sharpness and
    // its order: everything that was compared with the first frame failed, and
    // the page came out as a single noisy frame.
    const tried: string[] = [];
    const [first, ...others] = [42.3, 38.9, 39.2, 37.3, 38.8, 42, 44.8];
    const scene = createScene(
      { noiseTarget: 0.012, timeLimit: 40, noisyTimeLimit: 40 },
      {
        score: scoreWithNoise(0.0153),
        align: async ({ reference, frames: [frame] }) => {
          tried.push(`${reference.timestamp} ${frame.timestamp}`);
          const isAligned = ![reference, frame].some(
            ({ timestamp }) => timestamp === first,
          );
          return succeed([
            isAligned
              ? {
                  aligned: true,
                  referenceToFrame: IDENTITY_HOMOGRAPHY,
                  residual: 0,
                }
              : { aligned: false },
          ]);
        },
      },
    );
    await offerAll(scene, first, ...others);
    const { origin } = await finish(scene);
    expect(origin.strategy).toBe('stacked');
    expect(origin.frameCount).toBeGreaterThanOrEqual(3);
    // Nothing is tried twice, in neither direction.
    const pairs = tried.map((pair) => pair.split(' ').sort().join(' '));
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('does not count on frames at hand after one that did not fit', async () => {
    const scene = createScene(
      { noiseTarget: 0.01, timeLimit: 30, noisyTimeLimit: 30 },
      { ...noAlignment, score: scoreWithNoise(0.015) },
    );
    await offerAll(scene, 10, 9.9, 9.8);
    expect((await finish(scene)).origin).toMatchObject({
      reason: 'too-few-aligned',
      stopReason: 'time-up',
    });
  });

  it('only picks when the app wants one frame', async () => {
    const unexpected = (): never => {
      throw new Error('should not run');
    };
    const scene = createScene(
      { strategy: 'sharpest', timeLimit: 60_000 },
      { align: unexpected, fuse: unexpected },
    );
    await offerAll(scene, 1, 3, 2, 1, 1, 1, 1, 1);
    expect(scene.open()).toEqual([3]);
    expect(scene.states[scene.states.length - 1].progress).toBe(1);
    const { frame, origin } = await finish(scene);
    expect(frame.timestamp).toBe(3);
    expect(origin).toMatchObject({ reason: 'requested' });
  });

  it.each([
    [13, 5],
    [7, 1],
    [1, 1],
  ])(
    'with memory for %i frames it holds %i or fewer, and still stacks all',
    async (frames, most) => {
      const scene = createScene({
        noiseTarget: 0.01,
        memoryLimit: FRAME_BYTES * frames + 1,
      });
      for (let i = 0; i < 8; i++) {
        await scene.offer(10 - i / 100);
        expect(scene.open().length).toBeLessThanOrEqual(most);
      }
      expect(scene.stacks[0]).toHaveLength(8);
      // The reference is always at hand.
      expect(scene.open()).toContain(10);
      scene.collector.discard();
    },
  );

  it('drops frames that come while it is still looking at one', () => {
    const scene = createScene();
    const [first, second] = [stripes(1), stripes(2)];
    scene.collector.offer(first);
    scene.collector.offer(second);
    expect(second.isClosed).toBe(true);
    scene.collector.discard();
  });

  it('crops to the page and says where the crop was', async () => {
    const at = (x: number, y: number) => ({ x, y });
    const quads: unknown[] = [];
    const scene = createScene(
      {},
      {
        score: async ({ quad }) => {
          quads.push(quad?.topLeft);
          return succeed({ sharpness: 1, brightness: 1 });
        },
      },
    );
    await scene.offer(1, {
      topLeft: at(40, 60),
      topRight: at(120, 60),
      bottomRight: at(120, 160),
      bottomLeft: at(40, 160),
    });
    expect((await finish(scene)).frame).toMatchObject({
      width: 92,
      height: 106,
      origin: { offset: at(34, 54), fullSize: { width: SIZE, height: SIZE } },
    });
    // It was judged where it was, before the copy.
    expect(quads).toEqual([at(40, 60)]);
  });

  it('fails only when there is no frame at all', async () => {
    const result = await createScene().collector.finish(notAborted());
    expect(result).toMatchObject({ error: { code: 'capture-failed' } });
    const unscored = createScene(
      {},
      { score: async () => fail('capture-failed') },
    );
    await unscored.offer(1);
    expect((await finish(unscored)).frame.timestamp).toBe(1);
  });

  it('closes everything when discarded or aborted, also what is still in work', async () => {
    let release: (() => void) | undefined;
    const slow: StageOverrides = {
      align: async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return fail('aborted');
      },
    };
    const controller = new AbortController();
    for (const stop of ['discard', 'abort'] as const) {
      const scene = createScene({ timeLimit: 60_000 }, slow);
      await offerAll(scene, 10, 9.9);
      const pending = scene.collector.finish(controller);
      if (stop === 'discard') {
        scene.collector.discard();
      } else {
        controller.abort();
      }
      // The frames are still lent to the stage.
      expect(scene.open()).toEqual([10, 9.9]);
      release?.();
      expect(await pending).toMatchObject({ error: { code: 'aborted' } });
      expect(scene.open()).toEqual([]);
      expect(scene.problems).toEqual([]);
      const late = stripes(1);
      scene.collector.offer(late);
      expect(late.isClosed).toBe(true);
    }
  });
});
