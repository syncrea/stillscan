import {
  fail,
  IDENTITY_HOMOGRAPHY,
  succeed,
  type CaptureResult,
  type Frame,
} from '@stillscan/core';
import { captureBurst, type CaptureInput } from './capture';
import { notAborted, paintFrame } from './frames.testing';

/** A burst of small frames. The timestamp is used as the sharpness by the fake score below. */
const burstOf = (...sharpness: readonly number[]): readonly Frame[] =>
  sharpness.map((value) => stripes(value));

/** Stripes with full contrast, or with less. */
const stripes = (timestamp: number, contrast = 200, size = 160): Frame =>
  paintFrame(
    size,
    size,
    (x) => {
      const value = 120 + ((x >> 3) % 2 ? contrast : -contrast) / 2;
      return [value, value, value];
    },
    timestamp,
  );

type StageOverrides = Partial<CaptureInput['stages']>;

/** The frames as the capture holds them, which are not the ones it was given: it takes those over. */
let held: Frame[] = [];

const openFrames = (): readonly number[] =>
  held.filter(({ isClosed }) => !isClosed).map(({ timestamp }) => timestamp);

/** Stages that always work. */
const fakeStages = (
  overrides: StageOverrides = {},
): CaptureInput['stages'] => ({
  score: async ({ frame }) => {
    held.push(frame);
    return succeed({ sharpness: frame.timestamp, brightness: 0.5 });
  },
  align: async ({ frames }) =>
    succeed(
      frames.map(() => ({
        aligned: true,
        referenceToFrame: IDENTITY_HOMOGRAPHY,
        residual: 0,
      })),
    ),
  fuse: async () => succeed(stripes(-1)),
  ...overrides,
});

const capture = async (
  frames: CaptureInput['frames'],
  overrides?: StageOverrides,
  rest: Partial<CaptureInput> = {},
): Promise<CaptureResult> => {
  const result = await captureBurst(
    { frames, stages: fakeStages(overrides), ...rest },
    notAborted(),
  );
  if (!result.success) {
    throw new Error(result.error.code);
  }
  return result.value;
};

const sharpestBecause = (reason: string): object => ({
  origin: { strategy: 'sharpest', frameCount: 1, reason },
});

describe('captureBurst', () => {
  beforeEach(() => {
    held = [];
  });

  it('stacks a steady burst and closes everything else', async () => {
    const seen: number[] = [];
    const result = await capture(burstOf(9, 10, 9.5, 2), {
      align: async (input, context) => {
        seen.push(
          input.reference.timestamp,
          ...input.frames.map(({ timestamp }) => timestamp),
        );
        return fakeStages().align(input, context);
      },
    });
    expect(result.origin).toEqual({ strategy: 'stacked', frameCount: 3 });
    // The reference is the sharpest; the blurry frame does not take part.
    expect(seen).toEqual([10, 9.5, 9]);
    expect(result.frame.timestamp).toBe(-1);
    expect(held).toHaveLength(4);
    expect(openFrames()).toEqual([]);
  });

  it('returns the sharpest frame when stacking is not possible or not worth it', async () => {
    const cases: readonly (readonly [string, StageOverrides, number[]])[] = [
      ['too-few-sharp', {}, [10, 2, 3, 9.9]],
      [
        'too-few-aligned',
        {
          align: async ({ frames }) =>
            succeed(
              frames.map((_, i) =>
                i === 0
                  ? {
                      aligned: true,
                      referenceToFrame: IDENTITY_HOMOGRAPHY,
                      residual: 0,
                    }
                  : { aligned: false },
              ),
            ),
        },
        [10, 9.7, 9.8, 9.9],
      ],
      [
        'less-sharp',
        { fuse: async () => succeed(stripes(-1, 100)) },
        [9, 10, 9.5],
      ],
      [
        'stacking-failed',
        { fuse: async () => fail('graphics-lost') },
        [9, 10, 9],
      ],
      [
        'stacking-failed',
        { align: async () => fail('capture-failed') },
        [9, 10, 9],
      ],
      [
        'stacking-failed',
        { fuse: () => Promise.reject(new Error('a bug')) },
        [9, 10, 9],
      ],
    ];
    for (const [reason, overrides, sharpness] of cases) {
      held = [];
      const problems: string[] = [];
      const result = await capture(burstOf(...sharpness), overrides, {
        onProblem: ({ step }) => problems.push(step),
      });
      expect(result).toMatchObject(sharpestBecause(reason));
      expect(result.frame.timestamp).toBe(10);
      expect(openFrames()).toEqual([10]);
      expect(problems).toHaveLength(reason === 'stacking-failed' ? 1 : 0);
      result.frame.close();
    }
  });

  it('neither aligns nor merges when the app wants one frame', async () => {
    const unexpected = (): never => {
      throw new Error('should not run');
    };
    const result = await capture(
      burstOf(1, 3, 2),
      { align: unexpected, fuse: unexpected },
      { settings: { strategy: 'sharpest' } },
    );
    expect(result).toMatchObject(sharpestBecause('requested'));
    expect(result.frame.timestamp).toBe(3);
  });

  it('keeps only the sharpest frames that fit in memory', async () => {
    const kept: number[] = [];
    const result = await capture(
      burstOf(9.1, 9.5, 9.2, 9.9, 9.3),
      {
        align: async (input, context) => {
          kept.push(...input.frames.map(({ timestamp }) => timestamp));
          return fakeStages().align(input, context);
        },
      },
      { settings: { memoryLimit: 160 * 160 * 4 * 3 + 1 } },
    );
    expect(kept).toEqual([9.5, 9.3]);
    expect(result.origin).toMatchObject({ frameCount: 3 });
    // Even a limit that nothing fits in leaves one frame.
    const single = await capture(
      burstOf(1, 2),
      {},
      {
        settings: { memoryLimit: 10 },
      },
    );
    expect(single.frame.timestamp).toBe(2);
  });

  it('crops to the page and says where the crop was', async () => {
    const at = (x: number, y: number) => ({ x, y });
    const quads: unknown[] = [];
    const { frame } = await capture(
      burstOf(1),
      {
        score: async ({ quad }) => {
          quads.push(quad?.topLeft);
          return succeed({ sharpness: 1, brightness: 1 });
        },
      },
      {
        quad: {
          topLeft: at(40, 60),
          topRight: at(120, 60),
          bottomRight: at(120, 160),
          bottomLeft: at(40, 160),
        },
      },
    );
    expect(frame).toMatchObject({
      width: 90,
      height: 105,
      origin: { offset: at(35, 55), fullSize: { width: 160, height: 160 } },
    });
    expect(quads).toEqual([at(5, 5)]);
  });

  it('makes do with what arrived when the camera ends or scoring fails', async () => {
    const [first, second] = burstOf(1, 2);
    async function* endsEarly(): AsyncGenerator<Frame> {
      yield first;
      yield second;
      throw new Error('track ended');
    }
    const result = await capture(endsEarly(), {
      score: async ({ frame }) => {
        held.push(frame);
        return fail('capture-failed');
      },
    });
    expect(result).toMatchObject(sharpestBecause('stacking-failed'));
    expect(result.frame.timestamp).toBe(1);
    expect(openFrames()).toEqual([1]);
  });

  it('asks for no more frames than set, and skips those of another size', async () => {
    let asked = 0;
    function* endless(): Generator<Frame> {
      for (;;) {
        asked++;
        yield stripes(asked, 200, asked === 2 ? 100 : 160);
      }
    }
    const result = await capture(
      endless(),
      {},
      {
        settings: { maxFrames: 4, strategy: 'sharpest' },
      },
    );
    expect(asked).toBe(4);
    expect(result.frame).toMatchObject({ timestamp: 4, width: 160 });
  });

  it('fails only when there is no frame at all', async () => {
    const result = await captureBurst(
      { frames: [], stages: fakeStages() },
      notAborted(),
    );
    expect(result).toMatchObject({ error: { code: 'capture-failed' } });
  });

  it('closes everything when aborted, also a frame that arrives late', async () => {
    const controller = new AbortController();
    const [first, late] = burstOf(1, 2);
    let deliver: ((frame: Frame) => void) | undefined;
    async function* slow(): AsyncGenerator<Frame> {
      yield first;
      yield await new Promise<Frame>((resolve) => {
        deliver = resolve;
        controller.abort();
      });
    }
    const result = await captureBurst(
      { frames: slow(), stages: fakeStages() },
      controller,
    );
    expect(result).toMatchObject({ error: { code: 'aborted' } });
    expect(first.isClosed).toBe(true);
    deliver?.(late);
    await vi.waitFor(() => expect(late.isClosed).toBe(true));
  });

  it('closes a finished stack when aborted at the last moment', async () => {
    const controller = new AbortController();
    const stack = stripes(-1);
    const result = await captureBurst(
      {
        frames: burstOf(9, 10, 9),
        stages: fakeStages({
          fuse: async () => {
            controller.abort();
            return succeed(stack);
          },
        }),
      },
      controller,
    );
    expect(result).toMatchObject({ error: { code: 'aborted' } });
    expect(stack.isClosed).toBe(true);
    expect(openFrames()).toEqual([]);
  });
});
