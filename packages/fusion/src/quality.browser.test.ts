import {
  createFrame,
  frameArea,
  type CaptureResult,
  type CaptureStrategy,
  type Frame,
  type Point,
} from '@stillscan/core';
import {
  createGraphicsProvider,
  type GraphicsProvider,
} from '@stillscan/graphics';
import type { Burst, BurstOptions } from '@stillscan/testing';
import { createAlignStage } from './align';
import { captureBurst } from './capture';
import { cropFrame, quadInArea } from './crop';
import { notAborted, pixelsOf } from './frames.testing';
import { createFuseStage } from './fuse';
import { measureQuality, type Quality } from './quality.testing';
import { createDetailBurst } from './scene.testing';
import { createScoreStage } from './score';

/*
 * The evidence for stacking: single, sharpest and stacked frames of simulated
 * bursts against the clean page, printed as a table.
 *
 * Runs in Chromium only, because rendering the bursts takes most of the time
 * and the merge itself is tested in both browsers.
 */

const FRAMES = 10;
const SIZE = { width: 720, height: 960 };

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
    name: 'finger in 3 of 10 frames',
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
  readonly single: Quality;
  readonly sharpest: Quality;
  readonly returned: Quality;
  readonly origin: CaptureResult['origin'];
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
  const { quad } = still.truth[0];
  if (!quad) {
    throw new Error('no page');
  }
  const capture = async (
    strategy: CaptureStrategy,
    count = FRAMES,
  ): Promise<CaptureResult> => {
    const result = await captureBurst(
      {
        // The capture takes frames over, so it gets new ones around the same pixels.
        frames: rendered
          .slice(0, count)
          .map((frame) =>
            createFrame(frame.content, { timestamp: frame.timestamp }),
          ),
        quad,
        settings: { strategy },
        stages: {
          score: createScoreStage(),
          align: createAlignStage(),
          fuse: createFuseStage(graphics),
        },
      },
      notAborted(),
    );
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
    return measureQuality(
      frame,
      await cropFrame(truth.frame(index), area),
      quadInArea(truth.truth[index].quad ?? quad, area),
    );
  };
  const stacked = await capture('stacked');
  return {
    single: await judge(await capture('sharpest', 1)),
    sharpest: await judge(await capture('sharpest')),
    returned: await judge(stacked),
    origin: stacked.origin,
  };
};

const describeOrigin = (origin: CaptureResult['origin']): string =>
  origin.strategy === 'stacked'
    ? `stack of ${origin.frameCount}`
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
    const title = 'noise sharp  error';
    console.log(
      [
        `${''.padEnd(28)}| ${'first frame'.padEnd(19)} | ${'sharpest'.padEnd(19)} | ${'capture'.padEnd(19)} |`,
        `${'percent of the clean page'.padEnd(28)}|  ${title} |  ${title} |  ${title} |`,
        ...SCENES.map(({ name }) => {
          const { single, sharpest, returned, origin } = outcomeOf(name);
          return `${name.padEnd(28)}| ${cells(single)} | ${cells(sharpest)} | ${cells(returned)} | ${describeOrigin(origin)}`;
        }),
      ].join('\n'),
    );
  }, 300_000);

  it('is much cleaner than the sharpest frame, and closer to the page', () => {
    [
      'tripod, good light',
      'good light',
      'dim light',
      'dim light, strong tremor',
      'finger in 3 of 10 frames',
    ].forEach((name) => {
      const { sharpest, returned, origin } = outcomeOf(name);
      expect(origin.strategy).toBe('stacked');
      expect(returned.noise).toBeLessThan(sharpest.noise * 0.6);
      expect(returned.error).toBeLessThan(sharpest.error);
    });
  });

  it('never loses much sharpness against the sharpest frame', () => {
    outcomes.forEach(({ sharpest, returned }) =>
      expect(returned.sharpness).toBeGreaterThan(sharpest.sharpness * 0.8),
    );
  });

  it('is the sharpest frame when no frame is steady', () => {
    const { sharpest, returned, origin } = outcomeOf('page never at rest');
    expect(origin.strategy).toBe('sharpest');
    expect(returned).toEqual(sharpest);
  });
});
