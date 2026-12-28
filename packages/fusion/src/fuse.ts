import {
  createFrame,
  fail,
  IDENTITY_HOMOGRAPHY,
  succeed,
  type AlignedFrame,
  type FuseInput,
  type FuseStage,
  type PixelImage,
  type Result,
  type StageContext,
} from '@stillscan/core';
import type {
  GpuTexture,
  Graphics,
  GraphicsProvider,
  RenderTarget,
  TextureOptions,
} from '@stillscan/graphics';
import { breathe } from './breathe';
import { readFailure } from './failure';
import {
  ACCUMULATE,
  agree,
  DIVIDE,
  REDUCE,
  REDUCTION,
  sampleSpots,
  SPOTS,
  TOLERANCE,
  TRUST,
} from './fuse-shaders';
import { estimateGains, type Gain } from './gains';

type FuseCode =
  | 'aborted'
  | 'capture-failed'
  | 'graphics-unavailable'
  | 'graphics-lost'
  | 'out-of-memory';

/** The reference counts at least this much, so every pixel has a value even where no frame is trusted. */
const LEAST_REFERENCE = 1e-3;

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

const mergeOnGpu = async (
  graphics: Graphics,
  { reference, frames }: FuseInput,
  { signal }: StageContext,
): Promise<PixelImage> => {
  const { capabilities, draw, pass } = graphics;
  if (!capabilities.blendable.rgba16f) {
    throw new FuseFailure('graphics-unavailable', 'cannot draw to half floats');
  }
  const { width, height } = reference;
  const all: readonly AlignedFrame[] = [
    { frame: reference, referenceToFrame: IDENTITY_HOMOGRAPHY },
    // One shader compares all frames, and it cannot see more pictures than this.
    ...frames.slice(0, capabilities.maxTextures - 1),
  ];
  const held = new Set<GpuTexture>();
  const target = (options: TextureOptions): RenderTarget => {
    const texture = unwrap(graphics.createTarget(options));
    held.add(texture);
    return texture;
  };
  const release = (...textures: readonly GpuTexture[]): void => {
    graphics.free(...textures);
    textures.forEach((texture) => held.delete(texture));
  };
  /** Only one full-size frame is on the GPU at a time. */
  const withFrame = async (
    index: number,
    use: (
      texture: GpuTexture,
      sizes: Readonly<Record<string, readonly number[]>>,
    ) => void,
  ): Promise<void> => {
    await breathe();
    if (signal.aborted) {
      throw new FuseFailure('aborted');
    }
    const { frame, referenceToFrame } = all[index];
    const texture = unwrap(graphics.upload(frame));
    held.add(texture);
    use(texture, {
      u_referenceToFrame: referenceToFrame,
      u_size: [frame.width, frame.height],
    });
    release(texture);
  };

  try {
    const small = {
      width: Math.ceil(width / REDUCTION),
      height: Math.ceil(height / REDUCTION),
    };
    const copies: RenderTarget[] = [];
    for (let i = 0; i < all.length; i++) {
      await withFrame(i, (texture, uniforms) => {
        const copy = target(small);
        draw(pass(REDUCE), copy, { textures: { u_frame: texture }, uniforms });
        copies.push(copy);
      });
    }
    const copyTextures = Object.fromEntries(
      copies.map((copy, i) => [`u_small${i}`, copy]),
    );

    const spots = target({
      width: SPOTS,
      height: SPOTS * all.length,
      format: 'rgba16f',
    });
    draw(pass(sampleSpots(all.length)), spots, { textures: copyTextures });
    const gains: readonly Gain[] = estimateGains(
      unwrap(graphics.readFloats(spots)),
      SPOTS * SPOTS,
    );

    const agreed = target({ ...small, format: 'rgba16f' });
    draw(pass(agree(all.length)), agreed, {
      textures: copyTextures,
      uniforms: { u_gains: gains.flat() },
    });
    const tolerance = target({ ...small, format: 'rgba16f' });
    draw(pass(TOLERANCE), tolerance, { textures: { u_agreed: agreed } });

    const trust = target(small);
    const sum = target({ width, height, format: 'rgba16f' });
    for (let i = 0; i < all.length; i++) {
      await withFrame(i, (texture, uniforms) => {
        draw(pass(TRUST), trust, {
          textures: { u_small: copies[i], u_tolerance: tolerance },
          uniforms: { u_gain: gains[i] },
        });
        draw(pass(ACCUMULATE), sum, {
          textures: { u_frame: texture, u_trust: trust },
          uniforms: {
            ...uniforms,
            u_gain: gains[i],
            // Sums stay below 1, where half floats are finest.
            u_share: 1 / all.length,
            u_least: i === 0 ? LEAST_REFERENCE : 0,
          },
          blend: 'add',
        });
      });
    }
    release(...copies, spots, agreed, tolerance, trust);

    const mean = target({ width, height, format: 'rgba16f' });
    draw(pass(DIVIDE), mean, { textures: { u_sum: sum } });
    release(sum);
    return unwrap(graphics.readPixels(mean));
  } finally {
    release(...held);
  }
};

/**
 * The built-in fuse stage, in WebGL2: a mean of all frames that leaves out
 * what most of them do not show, such as a finger or a shadow passing by.
 *
 * It first compares small copies of all frames to find where each can be
 * trusted. Then it adds up the frames one after another, so the GPU holds one
 * full-size frame and one sum, however many frames there are.
 *
 * The result is `rgba16f`: averaging ten frames gives steps finer than a byte.
 */
export const createFuseStage =
  (graphics: GraphicsProvider): FuseStage =>
  async (input, context) => {
    const current = graphics.get();
    if (!current.success) {
      return current;
    }
    try {
      const pixels = await mergeOnGpu(current.value, input, context);
      const { timestamp, origin } = input.reference;
      return succeed(
        createFrame(
          { type: 'pixels', pixels },
          { timestamp, ...(origin && { origin }) },
        ),
      );
    } catch (error) {
      if (error instanceof FuseFailure) {
        return fail(error.code, error.message || undefined);
      }
      return readFailure(error);
    }
  };
