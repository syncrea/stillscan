import {
  applyHomography,
  createFrame,
  fail,
  IDENTITY_HOMOGRAPHY,
  quadFromSize,
  succeed,
  type AlignedFrame,
  type Frame,
  type FrameStack,
  type FuseInput,
  type FuseStage,
  type Homography,
  type PixelImage,
  type Quad,
  type Result,
  type StackAddition,
  type StackReading,
} from '@stillscan/core';
import type {
  GpuTexture,
  Graphics,
  GraphicsProvider,
  RenderTarget,
} from '@stillscan/graphics';
import { breathe } from './breathe';
import { readFailure } from './failure';
import { estimateGain, NO_GAIN, type Gain } from './gains';
import { updateNoise, type NoiseState } from './noise';
import { insideTest } from './sharpness';
import {
  ACCUMULATE,
  AGREE,
  CELLS,
  DIVIDE,
  ENERGY_SCALE,
  ERASE,
  MAX_COPIES,
  READ_STATE,
  REDUCE,
  REDUCE_SUM,
  REDUCTION,
  SAMPLE_SPOTS,
  SPOTS,
  TOLERANCE,
  TRUST,
} from './stack-shaders';

type FuseCode =
  | 'aborted'
  | 'capture-failed'
  | 'graphics-unavailable'
  | 'graphics-lost'
  | 'out-of-memory';

/** The reference counts at least this much, so every pixel has a value even where no frame is trusted. */
const LEAST_REFERENCE = 1e-3;

/** Weight of one frame in the sum. Keeps the sum of many frames in the range where half floats are fine. */
const SHARE = 1 / 32;

/**
 * How much edge contrast is put back that reading between pixels took away.
 * The curve loses 6 % on average for details four pixels wide, which 0.13
 * makes up for. On simulated pages the error is least between 0.15 and 0.2.
 */
const RESTORE = 0.15;

/** Rows that are read back at once, so that reading never blocks for long. */
const STRIP = 256;

/**
 * The quietest quarter of the blocks show paper, the others may have writing,
 * where the smallest shift looks like noise. The quarter mark of blocks of 16
 * pixels with nothing but noise is this share of their mean. (Independent
 * noise would give 0.75, but neighbours share some after reading between pixels.)
 */
const QUARTER_MARK = 0.65;

/** Unsettled cells that matter. A single one can be a misplaced edge. */
const MIN_OPEN_CELLS = 3;

/** Memory a stack takes on the GPU while a frame is added, in frames of its size with four bytes per pixel. */
export const STACK_FRAMES = 4;

/**
 * How far from pixel centres a frame is read, 0 for all on centres, which
 * loses nothing, and 1 for the average of a hand-held frame.
 */
const softnessOf = (
  h: Homography,
  { width, height }: { readonly width: number; readonly height: number },
): number => {
  const steps = 8;
  let sum = 0;
  for (let i = 0; i < steps * steps; i++) {
    const { x, y } = applyHomography(h, {
      x: Math.floor(((i % steps) * width) / steps) + 0.5,
      y: Math.floor((Math.floor(i / steps) * height) / steps) + 0.5,
    });
    const [fx, fy] = [x - 0.5, y - 0.5].map((v) => v - Math.floor(v));
    sum += fx * (1 - fx) + fy * (1 - fy);
  }
  // Positions spread evenly between centres give 1/6 per direction.
  return (3 * sum) / (steps * steps);
};

/** Carries a failure out of the passes, so they read top to bottom. Never leaves this file. */
class FuseFailure extends Error {
  readonly #code: FuseCode;

  constructor(code: FuseCode, detail?: string) {
    super(detail);
    this.#code = code;
  }

  get code(): FuseCode {
    return this.#code;
  }
}

const unwrap = <T>(result: Result<T, FuseCode | 'image-too-large'>): T => {
  if (result.success) {
    return result.value;
  }
  const { code, detail } = result.error;
  throw code === 'image-too-large'
    ? new FuseFailure('capture-failed', detail ?? 'larger than the GPU allows')
    : new FuseFailure(code, detail);
};

/** Runs passes and turns what they throw into a result. */
const guard = async <T>(
  run: () => Promise<T>,
): Promise<Result<T, FuseCode>> => {
  try {
    return succeed(await run());
  } catch (error) {
    if (error instanceof FuseFailure) {
      return fail(error.code, error.message || undefined);
    }
    return readFailure(error);
  }
};

const pauseUnlessAborted = async (signal: AbortSignal): Promise<void> => {
  await breathe();
  if (signal.aborted) {
    throw new FuseFailure('aborted');
  }
};

const quantileOf = (values: number[], share: number): number => {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length * share)] ?? 0;
};

/** The numbers of all cells inside the page. */
interface CellReading {
  /** Mean squared difference on blank paper between the newest frame and the picture. */
  readonly difference: number;
  /** Strength of the picture's edges relative to its brightness. */
  readonly sharpness: number;
  /** Brightness of the paper. */
  readonly paper: number;
  readonly hasErased: boolean;
  /** Whether enough frames agree about everything on the page. */
  readonly isSettled: boolean;
}

const summarizeCells = (
  cells: Float32Array,
  isInside: (cell: number) => boolean,
): CellReading => {
  const differences: number[] = [];
  const brightness: number[] = [];
  let energy = 0;
  let hasErased = false;
  let openCount = 0;
  for (let i = 0; i < cells.length / 4; i++) {
    // Erased spots count everywhere, because the desk is in the picture too.
    const flags = Math.round(cells[i * 4 + 3]);
    hasErased ||= (flags & 1) !== 0;
    if (isInside(i)) {
      openCount += flags >> 1;
      // After erasing, only the newest frame is left there, which says nothing.
      if ((flags & 1) === 0) {
        differences.push(cells[i * 4] / ENERGY_SCALE);
      }
      energy += cells[i * 4 + 1] / ENERGY_SCALE;
      brightness.push(cells[i * 4 + 2]);
    }
  }
  const paper = quantileOf(brightness, 0.5);
  return {
    difference: quantileOf(differences, 0.25) / QUARTER_MARK,
    sharpness:
      paper > 0
        ? Math.sqrt(Math.max(energy, 0) / Math.max(brightness.length, 1)) /
          paper
        : 0,
    paper,
    hasErased,
    isSettled: openCount < MIN_OPEN_CELLS,
  };
};

const openStack = async (
  graphics: Graphics,
  { reference, quad = quadFromSize(reference) }: FuseInput,
  signal: AbortSignal,
): Promise<FrameStack> => {
  const { gl, capabilities, draw, pass } = graphics;
  if (!capabilities.blendable.rgba16f) {
    throw new FuseFailure('graphics-unavailable', 'cannot draw to half floats');
  }
  const { width, height, timestamp, origin } = reference;
  const small = {
    width: Math.ceil(width / REDUCTION),
    height: Math.ceil(height / REDUCTION),
  };
  const held: GpuTexture[] = [];
  const target = (
    size: { readonly width: number; readonly height: number },
    format: 'rgba8' | 'rgba16f',
  ): RenderTarget => {
    const texture = unwrap(graphics.createTarget({ ...size, format }));
    held.push(texture);
    return texture;
  };
  const close = (): void => {
    graphics.free(...held);
    held.length = 0;
  };

  const isInside = isCellInside(quad, width, height);
  const readCells = (cells: RenderTarget): CellReading =>
    summarizeCells(unwrap(graphics.readFloats(cells)), isInside);

  try {
    const sum = target({ width, height }, 'rgba16f');
    const agreed = target(small, 'rgba16f');
    const tolerance = target(small, 'rgba16f');
    const trust = target(small, 'rgba8');
    const picture = target(small, 'rgba8');
    const kept = target(small, 'rgba8');
    const spots = target({ width: SPOTS, height: SPOTS }, 'rgba16f');
    const cells = target({ width: CELLS, height: CELLS }, 'rgba16f');
    const copies: RenderTarget[] = [];
    const gains: Gain[] = [];
    let frameCount = 0;
    let noise: NoiseState | undefined;
    let softness = 0;

    /** Lends a frame to the GPU. Only one full-size frame is there at a time. */
    const withFrame = async <T>(
      { frame, referenceToFrame }: AlignedFrame,
      use: (
        texture: GpuTexture,
        uniforms: Readonly<Record<string, readonly number[]>>,
      ) => T | Promise<T>,
    ): Promise<T> => {
      const texture = unwrap(graphics.upload(frame));
      try {
        return await use(texture, {
          u_referenceToFrame: referenceToFrame,
          u_size: [frame.width, frame.height],
        });
      } finally {
        graphics.free(texture);
      }
    };

    const readSpots = (texture: GpuTexture): Float32Array => {
      draw(pass(SAMPLE_SPOTS), spots, { textures: { u_small: texture } });
      return unwrap(graphics.readFloats(spots));
    };

    /** Finds out again what most frames show, now that there is one more. */
    const agree = (): void => {
      draw(pass(AGREE), agreed, {
        textures: Object.fromEntries(
          Array.from({ length: MAX_COPIES }, (_, i) => [
            `u_small${i}`,
            copies[i] ?? copies[0],
          ]),
        ),
        uniforms: {
          u_gains: Array.from(
            { length: MAX_COPIES },
            (_, i) => gains[i] ?? NO_GAIN,
          ).flat(),
          u_count: copies.length,
        },
      });
      draw(pass(TOLERANCE), tolerance, { textures: { u_agreed: agreed } });
    };

    const judge = (
      texture: GpuTexture,
      gain: Gain,
      output: RenderTarget,
    ): void =>
      draw(pass(TRUST), output, {
        textures: { u_small: texture, u_tolerance: tolerance },
        uniforms: { u_gain: gain },
      });

    /** Clears the sum where it shows something that most frames do not. */
    const erase = (): void => {
      draw(pass(REDUCE_SUM), picture, {
        textures: { u_sum: sum },
        uniforms: { u_size: [width, height] },
      });
      judge(picture, NO_GAIN, kept);
      // The smaller value wins, so nothing has to be copied to change the sum in place.
      gl.blendEquation(gl.MIN);
      draw(pass(ERASE), sum, { textures: { u_kept: kept }, blend: 'add' });
      gl.blendEquation(gl.FUNC_ADD);
    };

    /** Brings a frame to its place in small and compares its brightness. */
    const reduce = (
      texture: GpuTexture,
      uniforms: Readonly<Record<string, readonly number[]>>,
      output: RenderTarget,
    ): Gain => {
      draw(pass(REDUCE), output, { textures: { u_frame: texture }, uniforms });
      return frameCount === 0
        ? NO_GAIN
        : estimateGain(readSpots(agreed), readSpots(output));
    };

    const accumulate = (
      texture: GpuTexture,
      uniforms: Readonly<Record<string, readonly number[]>>,
      gain: Gain,
      isReference: boolean,
      isOnlyErased: boolean,
    ): void =>
      draw(pass(ACCUMULATE), sum, {
        textures: { u_frame: texture, u_trust: trust, u_kept: kept },
        uniforms: {
          ...uniforms,
          u_gain: gain,
          u_share: SHARE,
          u_least: isReference ? LEAST_REFERENCE : 0,
          u_onlyErased: isOnlyErased ? 1 : 0,
        },
        blend: 'add',
      });

    const readState = (
      texture: GpuTexture,
      uniforms: Readonly<Record<string, readonly number[]>>,
      gain: Gain,
    ): CellReading => {
      draw(pass(READ_STATE), cells, {
        textures: {
          u_frame: texture,
          u_sum: sum,
          u_kept: kept,
          u_agreed: agreed,
        },
        uniforms: { ...uniforms, u_gain: gain },
      });
      return readCells(cells);
    };

    /** Adds a frame and tells how the picture looks now. */
    const merge = (
      input: AlignedFrame,
      isReference: boolean,
      context: AbortSignal,
    ): Promise<CellReading> =>
      withFrame(input, async (texture, uniforms) => {
        const isNew = copies.length < MAX_COPIES;
        const copy = isNew ? target(small, 'rgba8') : picture;
        const gain = reduce(texture, uniforms, copy);
        // Half of the work is done; others may use the thread.
        await pauseUnlessAborted(context);
        if (isNew) {
          copies.push(copy);
          gains.push(gain);
          agree();
        }
        judge(copy, gain, trust);
        // Once the frames agree for good, the sum cannot turn out wrong any more.
        if (isNew) {
          erase();
        }
        accumulate(texture, uniforms, gain, isReference, false);
        frameCount++;
        softness += softnessOf(input.referenceToFrame, reference);
        const reading = readState(texture, uniforms, gain);
        return {
          ...reading,
          hasErased: isNew && reading.hasErased,
          // With the last small copy the question is closed.
          isSettled: reading.isSettled || copies.length === MAX_COPIES,
        };
      });

    /** Fills what was erased from frames that were added before, and gives the sharpness afterwards. */
    const refill = async (
      { earlier }: StackAddition,
      context: AbortSignal,
    ): Promise<number | undefined> => {
      let sharpness: number | undefined;
      // `kept` stays as it is meanwhile; `picture` is free for the small copy.
      for (const frame of earlier) {
        await pauseUnlessAborted(context);
        await withFrame(frame, (texture, uniforms) => {
          const gain = reduce(texture, uniforms, picture);
          judge(picture, gain, trust);
          const isReference = frame.frame === reference;
          accumulate(texture, uniforms, gain, isReference, true);
          if (frame === earlier[earlier.length - 1]) {
            sharpness = readState(texture, uniforms, gain).sharpness;
          }
        });
      }
      return sharpness;
    };

    const { sharpness: referenceSharpness } = await merge(
      { frame: reference, referenceToFrame: IDENTITY_HOMOGRAPHY },
      true,
      signal,
    );

    const add = async (
      input: StackAddition,
      context: AbortSignal,
    ): Promise<StackReading> => {
      await pauseUnlessAborted(context);
      const reading = await merge(input, false, context);
      const sharpness =
        (reading.hasErased ? await refill(input, context) : undefined) ??
        reading.sharpness;
      noise = updateNoise(noise, reading.difference);
      return {
        frameCount,
        isSettled: reading.isSettled,
        noise:
          reading.paper > 0 ? Math.sqrt(noise.variance) / reading.paper : 1,
        sharpness: referenceSharpness > 0 ? sharpness / referenceSharpness : 1,
      };
    };

    const read = async (context: AbortSignal): Promise<Frame> => {
      const data = new Uint16Array(width * height * 4);
      const strip = unwrap(
        graphics.createTarget({
          width,
          height: Math.min(STRIP, height),
          format: 'rgba16f',
        }),
      );
      try {
        for (let top = 0; top < height; top += STRIP) {
          await pauseUnlessAborted(context);
          draw(pass(DIVIDE), strip, {
            textures: { u_sum: sum },
            uniforms: {
              u_top: top,
              u_restore: RESTORE * (softness / frameCount),
            },
          });
          const pixels: PixelImage = unwrap(
            graphics.readPixels(strip, {
              x: 0,
              y: 0,
              width,
              height: Math.min(STRIP, height - top),
            }),
          );
          data.set(pixels.data, top * width * 4);
        }
      } finally {
        graphics.free(strip);
      }
      return createFrame(
        { type: 'pixels', pixels: { format: 'rgba16f', width, height, data } },
        { timestamp, ...(origin && { origin }) },
      );
    };

    return {
      add: (input, context) => guard(() => add(input, context.signal)),
      read: (context) => guard(() => read(context.signal)),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
};

/** Tells for each cell of the reading grid whether it lies in the page. */
function isCellInside(
  quad: Quad,
  width: number,
  height: number,
): (cell: number) => boolean {
  const isInside = insideTest(quad);
  const flags = Array.from({ length: CELLS * CELLS }, (_, i) => {
    const x = ((i % CELLS) * width) / CELLS;
    const y = (Math.floor(i / CELLS) * height) / CELLS;
    return isInside(x, y) && isInside(x + 10, y + 10);
  });
  return (cell) => flags[cell];
}

/**
 * The built-in fuse stage, in WebGL2: a running mean of all frames that leaves
 * out what most of them do not show, such as a finger or a shadow passing by.
 *
 * To find such spots it compares small copies of the first frames. When later
 * frames show that an earlier one was wrong, the picture is erased there and
 * filled again from the earlier frames still at hand. The memory stays the
 * same however many frames there are: the sum, one frame, and the small copies.
 *
 * The result is `rgba16f`: averaging many frames gives steps finer than a byte.
 */
export const createFuseStage =
  (provider: GraphicsProvider): FuseStage =>
  async (input, { signal }) => {
    if (signal.aborted) {
      return fail('aborted');
    }
    const graphics = provider.get();
    return graphics.success
      ? guard(() => openStack(graphics.value, input, signal))
      : graphics;
  };
