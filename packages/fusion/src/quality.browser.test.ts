import {
  createFrame,
  frameArea,
  type CaptureResult,
  succeed,
  type CaptureOrigin,
  type CaptureSettings,
  type StageContext,
  type Frame,
  type Point,
} from '@stillscan/core';
import {
  createGraphicsProvider,
  type GraphicsProvider,
} from '@stillscan/graphics';
import type { Burst, BurstOptions } from '@stillscan/testing';
import { createAlignStage } from './align';
import { breathe } from './breathe';
import { createCollector } from './collector';
import { cropFrame, quadInArea } from './crop';
import { notAborted, pixelsOf } from './frames.testing';

import { measureQuality, type Quality } from './quality.testing';
import { createDetailBurst } from './scene.testing';
import { createScoreStage } from './score';
import { createFuseStage } from './stack';

/*
 * The evidence for stacking: the sharpest frame and the stack against the
 * clean page, on simulated frames, printed as a table.
 *
 * Runs in Chromium only, because rendering the bursts takes most of the time
 * and the merge itself is tested in both browsers.
 */

/** Frames that come in, a third of a second to half a second of the camera's. */
const FRAMES = 12;
const SIZE = { width: 720, height: 960 };

/** Half the noise of a frame in good light. */
const STACKED = 0.003;

interface Scene {
  readonly name: string;
  readonly options: Partial<BurstOptions>;
  /** Where the page lies in a frame, when it does not stay. */
  readonly shiftAt?: (index: number) => Point;
  /** Paints over a rendered frame. */
  readonly spoil?: (frame: Frame, index: number) => void;
}

/** Darkens a round spot, like a finger over the page. */
const cover = (frame: Frame, centre: Point, radius: number): void => {
  const { data, width, height } = pixelsOf(frame);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (Math.hypot(x - centre.x, y - centre.y) < radius) {
        data.set([150, 100, 80], (y * width + x) * 4);
      }
    }
  }
};

const DIM = { brightness: 0.12, noise: 3, exposureTime: 1 / 30 };

const SCENES: readonly Scene[] = [
  { name: 'tripod, good light', options: { tremor: 0 } },
  { name: 'good light', options: {} },
  {
    name: 'good light, strong tremor',
    options: { tremor: 0.3, exposureTime: 1 / 60 },
  },
  { name: 'dim light', options: DIM },
  { name: 'dim light, strong tremor', options: { ...DIM, tremor: 0.3 } },
  {
    name: 'finger in the first 3 frames',
    options: {},
    spoil: (frame, i) => {
      if (i < 3) {
        cover(frame, { x: 300 + i * 30, y: 400 }, 70);
      }
    },
  },
  {
    name: 'page leaves after frame 5',
    options: {},
    shiftAt: (i) => ({ x: i > 5 ? (i - 5) * 0.09 : 0, y: 0 }),
  },
  {
    name: 'page never at rest',
    options: { tremor: 2.5, exposureTime: 1 / 30 },
  },
];

interface Outcome {
  readonly sharpest: Quality;
  /** With a few frames merged, whatever the light. */
  readonly reached: Quality;
  readonly reachedOrigin: CaptureOrigin;
  /** With the default settings. */
  readonly usualOrigin: CaptureOrigin;
  /** With all frames. */
  readonly full: Quality;
  readonly fullOrigin: CaptureOrigin;
}

let graphics: GraphicsProvider;
beforeAll(() => {
  graphics = createGraphicsProvider();
});
afterAll(() => graphics.dispose());

const runScene = async ({
  options,
  shiftAt,
  spoil,
}: Scene): Promise<Outcome> => {
  const settings = { imageSize: SIZE, frameCount: FRAMES, ...options };
  // The same poses with and without noise and motion blur.
  const [still, stillClean] = [{}, { noise: 0, exposureTime: 0 }].map((extra) =>
    createDetailBurst({ ...settings, ...extra }),
  );
  const burstAt = (index: number, isClean: boolean): Burst => {
    const shift = shiftAt?.(index);
    return shift?.x
      ? createDetailBurst({
          ...settings,
          ...(isClean && { noise: 0, exposureTime: 0 }),
          shift,
        })
      : isClean
        ? stillClean
        : still;
  };
  const rendered = still.truth.map((_, i) => {
    const frame = burstAt(i, false).frame(i);
    spoil?.(frame, i);
    return frame;
  });
  const quads = rendered.map((_, i) => burstAt(i, false).truth[i].quad);
  const capture = async (
    settings: Partial<CaptureSettings>,
  ): Promise<CaptureResult> => {
    let isDone = false;
    let pending = 0;
    // Counts what is going on, to hand over a frame only when the last one is through.
    const watched =
      <TInput, TOutput>(
        run: (input: TInput, context: StageContext) => TOutput,
      ) =>
      async (
        input: TInput,
        context: StageContext,
      ): Promise<Awaited<TOutput>> => {
        pending++;
        try {
          return await run(input, context);
        } finally {
          pending--;
        }
      };
    const collector = createCollector({
      settings,
      stages: {
        score: watched(createScoreStage()),
        align: watched(createAlignStage()),
        fuse: async (input, context) => {
          const opened = await watched(createFuseStage(graphics))(
            input,
            context,
          );
          return opened.success
            ? succeed({ ...opened.value, add: watched(opened.value.add) })
            : opened;
        },
      },
      onState: ({ progress }) => {
        isDone = progress === 1;
      },
    });
    for (let i = 0; i < FRAMES && !isDone; i++) {
      // The collector takes frames over, so it gets a new one around the same pixels.
      const { content, timestamp } = rendered[i];
      collector.offer(createFrame(content, { timestamp }), quads[i]);
      for (let quiet = 0; quiet < 6; quiet++) {
        await breathe();
        quiet = pending > 0 ? -1 : quiet;
      }
    }
    const result = await collector.finish(notAborted(), { timeLimit: 0 });
    if (!result.success) {
      throw new Error(result.error.code);
    }
    return result.value;
  };
  const judge = async ({ frame }: CaptureResult): Promise<Quality> => {
    const index = rendered.findIndex(
      ({ timestamp }) => timestamp === frame.timestamp,
    );
    const truth = burstAt(index, true);
    const area = frameArea(frame);
    const { quad } = truth.truth[index];
    if (!quad) {
      throw new Error('no page');
    }
    return measureQuality(
      frame,
      await cropFrame(truth.frame(index), area),
      quadInArea(quad, area),
    );
  };
  const reached = await capture({ noiseTarget: STACKED });
  const usual = await capture({});
  const full = await capture({ noiseTarget: 0 });
  return {
    sharpest: await judge(await capture({ strategy: 'sharpest' })),
    reached: await judge(reached),
    reachedOrigin: reached.origin,
    usualOrigin: usual.origin,
    full: await judge(full),
    fullOrigin: full.origin,
  };
};

const describeOrigin = (origin: CaptureOrigin): string =>
  origin.strategy === 'stacked'
    ? `${origin.frameCount}, ${origin.stopReason}`
    : `sharpest (${origin.reason})`;

const cells = ({ noise, sharpness, error }: Quality): string =>
  `${noise.toFixed(2).padStart(6)} ${sharpness.toFixed(0).padStart(5)} ${error.toFixed(2).padStart(6)}`;

const isChromium = navigator.userAgent.includes('Chrome');

describe.runIf(isChromium)('quality of a capture', { timeout: 300_000 }, () => {
  const outcomes = new Map<string, Outcome>();

  const outcomeOf = (name: string): Outcome => {
    const outcome = outcomes.get(name);
    if (!outcome) {
      throw new Error(`no scene ${name}`);
    }
    return outcome;
  };

  beforeAll(async () => {
    for (const scene of SCENES) {
      outcomes.set(scene.name, await runScene(scene));
    }
    console.log(
      [
        `Percent of the clean page: noise, sharpness, error | frames`,
        ...SCENES.map(({ name }) => {
          const outcome = outcomeOf(name);
          return [
            name.padEnd(28),
            `sharpest ${cells(outcome.sharpest)}`,
            `target ${cells(outcome.reached)} (${describeOrigin(outcome.reachedOrigin)})`,
            `all ${cells(outcome.full)} (${describeOrigin(outcome.fullOrigin)})`,
          ].join(' | ');
        }),
      ].join('\n'),
    );
  }, 900_000);

  it('is much cleaner than the sharpest frame, and closer to the page', () => {
    [
      'tripod, good light',
      'good light',
      'dim light',
      'dim light, strong tremor',
      'finger in the first 3 frames',
    ].forEach((name) => {
      const { sharpest, reached, reachedOrigin } = outcomeOf(name);
      expect(reachedOrigin.strategy).toBe('stacked');
      expect(reached.noise).toBeLessThan(sharpest.noise * 0.6);
      expect(reached.error).toBeLessThan(sharpest.error);
    });
  });

  it('stops early in good light and goes on in dim light', () => {
    const good = outcomeOf('good light').reachedOrigin;
    const dim = outcomeOf('dim light').reachedOrigin;
    expect(good).toMatchObject({ stopReason: 'target-reached' });
    expect(good.frameCount).toBeLessThanOrEqual(8);
    expect(dim).toMatchObject({ stopReason: 'time-up' });
    expect(dim.frameCount).toBeGreaterThan(8);
  });

  it('takes one frame in good light and merges in dim light', () => {
    expect(outcomeOf('good light').usualOrigin).toMatchObject({
      strategy: 'sharpest',
      reason: 'low-noise',
    });
    expect(outcomeOf('dim light').usualOrigin.strategy).toBe('stacked');
  });

  it('never loses much sharpness against the sharpest frame', () => {
    outcomes.forEach(({ sharpest, reached, full }) =>
      [reached, full].forEach(({ sharpness }) =>
        expect(sharpness).toBeGreaterThan(sharpest.sharpness * 0.8),
      ),
    );
  });

  it('is the sharpest frame when no frame is steady', () => {
    const { sharpest, full, fullOrigin } = outcomeOf('page never at rest');
    expect(fullOrigin.strategy).toBe('sharpest');
    expect(full).toEqual(sharpest);
  });
});
