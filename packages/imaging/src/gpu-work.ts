import {
  fail,
  type Failure,
  type Frame,
  type Result,
  type StageContext,
} from '@stillscan/core';
import type {
  Graphics,
  GraphicsProvider,
  GpuTexture,
  RenderTarget,
  TextureFormat,
} from '@stillscan/graphics';
import { leaveTexture, pickUpTexture } from './handover';

/** What every image step can fail with, whatever it does. */
export type GpuCode =
  | 'aborted'
  | 'out-of-memory'
  | 'image-too-large'
  | 'graphics-unavailable'
  | 'graphics-lost';

type StepResult<TValue> = Result<TValue, GpuCode>;

/** Carries an expected failure out of nested image steps. Never leaves `runOnGpu`. */
class GpuFailure extends Error {
  constructor(readonly failure: Failure<{ readonly code: GpuCode }>) {
    super(failure.error.code);
  }
}

/** The value, or an early way out of `runOnGpu` with the failure. */
export const need = <TValue>(result: StepResult<TValue>): TValue => {
  if (!result.success) {
    throw new GpuFailure(result);
  }
  return result.value;
};

/** Graphics for one piece of work. Everything made through it is freed when the work ends. */
export interface GpuWork {
  readonly graphics: Graphics;
  /** The finest format this GPU can draw to and filter. */
  readonly workFormat: TextureFormat;
  /** The frame as a texture, sent to the GPU unless it is still there. */
  readonly upload: (frame: Frame) => GpuTexture;
  /** Keeps a texture on the GPU for whoever uploads this frame next. */
  readonly leave: (frame: Frame, texture: GpuTexture) => void;
  readonly target: (
    size: { readonly width: number; readonly height: number },
    format: TextureFormat,
  ) => RenderTarget;
  readonly free: (texture: GpuTexture) => void;
  /** Stops the work when nobody needs it any more. */
  readonly checkAborted: () => void;
}

/** Runs image steps on the shared context and turns every expected way to fail into a code. */
export const runOnGpu = async <TValue>(
  provider: GraphicsProvider,
  { signal }: StageContext,
  work: (gpu: GpuWork) => TValue | Promise<TValue>,
): Promise<StepResult<TValue>> => {
  if (signal.aborted) {
    return fail('aborted');
  }
  const provided = provider.get();
  if (!provided.success) {
    return provided;
  }
  const graphics = provided.value;
  const made = new Set<GpuTexture>();
  const keep = <T extends GpuTexture>(texture: T): T => {
    made.add(texture);
    return texture;
  };
  try {
    const value = await work({
      graphics,
      workFormat: graphics.capabilities.renderable.rgba16f
        ? 'rgba16f'
        : 'rgba8',
      upload: (frame) =>
        keep(pickUpTexture(graphics, frame) ?? need(graphics.upload(frame))),
      leave: (frame, texture) => {
        made.delete(texture);
        leaveTexture(graphics, frame, texture);
      },
      target: ({ width, height }, format) =>
        keep(need(graphics.createTarget({ width, height, format }))),
      free: (texture) => {
        made.delete(texture);
        graphics.free(texture);
      },
      checkAborted: () => {
        if (signal.aborted) {
          throw new GpuFailure(fail('aborted'));
        }
      },
    });
    return signal.aborted ? fail('aborted') : { success: true, value };
  } catch (error) {
    if (error instanceof GpuFailure) {
      return error.failure;
    }
    // Browsers report an array they cannot allocate this way.
    if (error instanceof RangeError) {
      return fail('out-of-memory', error.message);
    }
    throw error;
  } finally {
    graphics.free(...made);
    // Now, not with the next work: what was freed is large.
    graphics.gl.flush();
  }
};
