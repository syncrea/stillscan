/** The worker of the speed page. Like the scanner's it is started twice: one runs the model, the other one the rest. */
import {
  createFrame,
  fail,
  succeed,
  type ErrorCode,
  type Frame,
  type FrameStack,
  type ModelDefinition,
  type Quad,
  type Rect,
  type Result,
  type StageContext,
} from '@stillscan/core';
import { createDetector, type Detector } from '@stillscan/detection/worker';
import {
  createAlignStage,
  createFuseStage,
  createScoreStage,
} from '@stillscan/fusion';
import {
  createEnhanceStage,
  createRectifyStage,
  enhancementSteps,
} from '@stillscan/imaging';
import { serveOperations } from '@stillscan/runtime';
import {
  SHRINK_WAYS,
  STRIP_WAYS,
  type ShrinkWay,
  type StripWay,
  type WayReport,
} from './speed-ways';
import { createTimedGraphics, type GpuTimes } from './timed-graphics';

type Answer<T> = Promise<Result<T, ErrorCode>>;

export interface WorkTimes extends GpuTimes {
  readonly total: number;
}

const graphics = createTimedGraphics();
const score = createScoreStage();
const align = createAlignStage();
const fuse = createFuseStage(graphics.provider);
const rectify = createRectifyStage(graphics.provider);
const enhance = createEnhanceStage(graphics.provider);

let detector: Detector | undefined;
let open:
  | {
      readonly stack: FrameStack;
      readonly reference: Frame;
      readonly quad: Quad;
    }
  | undefined;

const time = async <T>(
  work: () => Promise<Result<T, ErrorCode>>,
): Promise<{
  readonly result: Result<T, ErrorCode>;
  readonly times: WorkTimes;
}> => {
  graphics.take();
  const start = performance.now();
  const result = await work();
  return {
    result,
    times: { ...graphics.take(), total: performance.now() - start },
  };
};

const cropped = async (
  { content }: Frame,
  { x, y, width, height }: Rect,
): Promise<Frame> => {
  if (content.type === 'pixels') {
    throw new Error('expected a camera frame');
  }
  return createFrame({
    type: 'bitmap',
    bitmap: await createImageBitmap(
      content.type === 'bitmap' ? content.bitmap : content.videoFrame,
      x,
      y,
      width,
      height,
    ),
  });
};

const closeStack = (): void => {
  open?.stack.close();
  open?.reference.close();
  open = undefined;
};

const handlers = {
  load: async (input: {
    readonly model: ModelDefinition;
    readonly wasmUrl: string;
  }): Answer<number> => {
    const start = performance.now();
    const loaded = await createDetector(input);
    if (!loaded.success) {
      return loaded;
    }
    detector = loaded.value;
    return succeed(performance.now() - start);
  },

  /** The model alone, on a picture that is small already. Its content does not matter for the time. */
  detect: async (
    input: Record<string, never>,
    context: StageContext,
  ): Answer<number> => {
    void input;
    if (!detector) {
      return fail('detection-failed', 'no model');
    }
    const [width, height] = [480, 640];
    const frame = createFrame({
      type: 'pixels',
      pixels: {
        format: 'rgba8',
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4).fill(128),
      },
    });
    const start = performance.now();
    const found = await detector.detect({ frame }, context);
    return found.success ? succeed(performance.now() - start) : found;
  },

  strips: async ({
    way,
    frame,
    area,
  }: {
    readonly way: StripWay;
    readonly frame: Frame;
    readonly area: Rect;
  }): Answer<WayReport> => {
    const provided = graphics.provider.get();
    return provided.success
      ? STRIP_WAYS[way](frame, area, provided.value)
      : provided;
  },

  shrink: async ({
    way,
    frame,
  }: {
    readonly way: ShrinkWay;
    readonly frame: Frame;
  }): Answer<WayReport> => {
    const provided = graphics.provider.get();
    return provided.success
      ? SHRINK_WAYS[way](
          frame,
          { x: 0, y: 0, width: frame.width, height: frame.height },
          provided.value,
        )
      : provided;
  },

  /** Starts a stack, or adds a frame to it, with the SDK's own stages. */
  merge: async (
    { frame, area }: { readonly frame: Frame; readonly area: Rect },
    context: StageContext,
  ): Answer<{
    readonly step: 'open' | 'add';
    readonly copy: number;
    readonly score: number;
    /** Noise of this frame, as the SDK measures it. */
    readonly noise?: number;
    readonly align: number;
    readonly isAligned: boolean;
    readonly merge: WorkTimes;
  }> => {
    const start = performance.now();
    const part = await cropped(frame, area);
    const copy = performance.now() - start;
    const { width, height } = part;
    const quad: Quad = {
      topLeft: { x: width * 0.05, y: height * 0.05 },
      topRight: { x: width * 0.95, y: height * 0.05 },
      bottomRight: { x: width * 0.95, y: height * 0.95 },
      bottomLeft: { x: width * 0.05, y: height * 0.95 },
    };
    const scored = await time(() => score({ frame: part, quad }, context));
    const facts = {
      copy,
      score: scored.times.total,
      ...(scored.result.success && { noise: scored.result.value.noise }),
    };
    if (!open) {
      const opened = await time(() => fuse({ reference: part, quad }, context));
      if (!opened.result.success) {
        part.close();
        return opened.result;
      }
      open = { stack: opened.result.value, reference: part, quad };
      return succeed({
        step: 'open',
        ...facts,
        align: 0,
        isAligned: true,
        merge: opened.times,
      });
    }
    const { stack, reference } = open;
    const aligned = await time(() =>
      align({ reference, frames: [part], quad: open?.quad ?? quad }, context),
    );
    const alignment = aligned.result.success
      ? aligned.result.value[0]
      : undefined;
    const referenceToFrame = alignment?.aligned
      ? alignment.referenceToFrame
      : ([1, 0, 0, 0, 1, 0, 0, 0, 1] as const);
    const added = await time(() =>
      stack.add(
        {
          frame: part,
          referenceToFrame,
          // Refilling would mix a second kind of work into the time.
          earlier: [],
        },
        context,
      ),
    );
    part.close();
    return added.result.success
      ? succeed({
          step: 'add',
          ...facts,
          align: aligned.times.total,
          isAligned: alignment?.aligned ?? false,
          merge: added.times,
        })
      : added.result;
  },

  /** Reads the stack, straightens it and gives it the default look. */
  finish: async (
    input: Record<string, never>,
    context: StageContext,
  ): Answer<{
    readonly read: WorkTimes;
    readonly rectify: WorkTimes;
    readonly enhance: WorkTimes;
  }> => {
    void input;
    if (!open) {
      return fail('capture-failed', 'there is no stack');
    }
    const { stack, quad } = open;
    const frames: Frame[] = [];
    try {
      const read = await time(() => stack.read(context));
      if (!read.result.success) {
        return read.result;
      }
      const picture = read.result.value;
      frames.push(picture);
      const straight = await time(() =>
        rectify({ frame: picture, quad }, context),
      );
      if (!straight.result.success) {
        return straight.result;
      }
      const page = straight.result.value.frame;
      frames.push(page);
      const looked = await time(() =>
        enhance(
          {
            frame: page,
            steps: enhancementSteps({ preset: 'colour' }),
            frameCount: 4,
          },
          context,
        ),
      );
      if (!looked.result.success) {
        return looked.result;
      }
      frames.push(looked.result.value);
      return succeed({
        read: read.times,
        rectify: straight.times,
        enhance: looked.times,
      });
    } finally {
      frames.forEach((frame) => frame.close());
      closeStack();
    }
  },
};

export type SpeedOperations = typeof handlers;

serveOperations(handlers);
