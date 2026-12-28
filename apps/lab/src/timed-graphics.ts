import type { Result } from '@stillscan/core';
import {
  createGraphicsProvider,
  type Graphics,
  type GraphicsProvider,
} from '@stillscan/graphics';

/** Where the time of a piece of GPU work went, in milliseconds. */
export interface GpuTimes {
  /** Building the shaders. Only the first use of each costs something. */
  readonly shaders: number;
  readonly upload: number;
  readonly passes: number;
  readonly readback: number;
}

export interface TimedGraphics {
  readonly provider: GraphicsProvider;
  /** The times since the last call. */
  readonly take: () => GpuTimes;
}

const NO_TIME: GpuTimes = { shaders: 0, upload: 0, passes: 0, readback: 0 };

/**
 * The graphics of the SDK with a stopwatch. The GPU works on by itself, so
 * after an upload and before a readback it is made to finish by reading one
 * pixel. That costs a little: the sum is somewhat more than without it.
 */
export const createTimedGraphics = (): TimedGraphics => {
  const inner = createGraphicsProvider();
  let times = NO_TIME;
  let known: { readonly of: Graphics; readonly timed: Graphics } | undefined;

  const measure = <T>(name: keyof GpuTimes, work: () => T): T => {
    const start = performance.now();
    const value = work();
    times = { ...times, [name]: times[name] + performance.now() - start };
    return value;
  };

  const wrap = (graphics: Graphics): Graphics => {
    const probe = graphics.createTarget({ width: 1, height: 1 });
    const finish = (): void => {
      if (probe.success) {
        graphics.readPixels(probe.value);
      }
    };
    return {
      ...graphics,
      upload: (...args) =>
        measure('upload', () => {
          const texture = graphics.upload(...args);
          finish();
          return texture;
        }),
      pass: (...args) => measure('shaders', () => graphics.pass(...args)),
      createTarget: (options) =>
        measure('passes', () => graphics.createTarget(options)),
      draw: (...args) => measure('passes', () => graphics.draw(...args)),
      readPixels: (...args) => {
        measure('passes', finish);
        return measure('readback', () => graphics.readPixels(...args));
      },
      readFloats: (...args) => {
        measure('passes', finish);
        return measure('readback', () => graphics.readFloats(...args));
      },
    };
  };

  return {
    provider: {
      get: (): Result<Graphics, 'graphics-unavailable'> => {
        const got = inner.get();
        if (!got.success) {
          return got;
        }
        if (known?.of !== got.value) {
          known = { of: got.value, timed: wrap(got.value) };
        }
        return { success: true, value: known.timed };
      },
      losses: inner.losses,
      dispose: inner.dispose,
    },
    take: () => {
      const taken = times;
      times = NO_TIME;
      return taken;
    },
  };
};
