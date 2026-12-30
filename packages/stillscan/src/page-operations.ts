import {
  fail,
  moveFrame,
  succeed,
  type AlignedFrame,
  type Alignment,
  type Detection,
  type DetectInput,
  type EnhanceInput,
  type ErrorCode,
  type Frame,
  type FrameScore,
  type FrameStack,
  type FuseInput,
  type Homography,
  type Quad,
  type RectifiedPage,
  type RectifyInput,
  type Result,
  type ScoreInput,
  type StackReading,
  type StageContext,
  type Stages,
} from '@stillscan/core';

/** What the worker tells the page while it collects frames. */
export interface CollectionProgress {
  readonly collectionId: number;
  /** 0 to 1. */
  readonly progress: number;
  /** Nobody has to hold still for more frames. */
  readonly isReady: boolean;
  /** One frame has too much noise. */
  readonly isNoisy: boolean;
  /** Noise of one frame. Left out until it was measured. */
  readonly singleNoise?: number;
  /** The best frame is from while the page moved. */
  readonly isMoving: boolean;
}

/** What the worker tells the page while the model loads. */
export interface LoadingProgress {
  /** 0 to 1. Left out when the size of the files is not known. */
  readonly progress?: number;
}

/** Like the detect stage, but any error code may come back. */
type FindPage = (
  input: DetectInput,
  context: StageContext,
) => Answer<Detection>;

/** What the worker tells the page once a capture needs no more frames. */
export type CollectionTaken = Pick<CollectionProgress, 'collectionId'>;

export interface WorkerProblem {
  readonly step: string;
  readonly detail: string;
}

/** Something the page has to do something about. */
export interface WorkerTrouble {
  /** The phone took the GPU away, or several frames in a row were black. */
  readonly type: 'graphics-lost' | 'black-pictures';
}

export interface PageOperationsOptions {
  readonly stages: Partial<Stages>;
  readonly onProgress: (progress: CollectionProgress) => void;
  /** The collection has all its frames; the page is made without the camera. */
  readonly onTaken: (taken: CollectionTaken) => void;
  readonly onProblem: (problem: WorkerProblem) => void;
  readonly onLoading: (loading: LoadingProgress) => void;
  readonly onTrouble: (trouble: WorkerTrouble) => void;
  /** Finds the page in a small picture, in its pixels. The frame is borrowed. */
  readonly findPage: FindPage;
}

/** A stack of a replaced fuse stage, and the frames it may ask for again. */
interface OpenStack {
  readonly stack: FrameStack;
  readonly frames: Map<number, Frame>;
}

type Answer<T> = Promise<Result<T, ErrorCode>>;

const describe = (error: unknown): string =>
  error instanceof Error ? (error.stack ?? error.message) : String(error);

/**
 * What the page does for the worker: it hears about the progress and runs the
 * stages that the app replaced. An exception in such a stage becomes a code,
 * so it costs a frame or a capture but never the scanner.
 */
export const createPageOperations = ({
  stages,
  onProgress,
  onTaken,
  onProblem,
  onLoading,
  onTrouble,
  findPage,
  // The handlers' types are what the worker's side is typed with.
  // eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
}: PageOperationsOptions) => {
  const stacks = new Map<number, OpenStack>();
  let nextStackId = 1;
  let reference: { readonly id: number; readonly frame: Frame } | undefined;

  const run = async <T>(
    name: string,
    code: 'capture-failed' | 'detection-failed',
    work: (() => Answer<T>) | undefined,
  ): Answer<T> => {
    if (!work) {
      return fail(code, `the stage "${name}" was not replaced`);
    }
    try {
      return await work();
    } catch (error) {
      const detail = `the replaced stage "${name}" threw: ${describe(error)}`;
      onProblem({ step: name, detail });
      return fail(code, detail);
    }
  };

  const releaseReference = (): void => {
    reference?.frame.close();
    reference = undefined;
  };

  const closeStack = (id: number): void => {
    const open = stacks.get(id);
    stacks.delete(id);
    open?.frames.forEach((frame) => frame.close());
    open?.stack.close();
  };

  const missing = <T>(): Result<T, ErrorCode> =>
    fail('capture-failed', 'the stack is closed');

  const handlers = {
    progress: async (input: CollectionProgress): Answer<undefined> => {
      onProgress(input);
      return succeed(undefined);
    },
    taken: async (input: CollectionTaken): Answer<undefined> => {
      onTaken(input);
      return succeed(undefined);
    },
    problem: async (input: WorkerProblem): Answer<undefined> => {
      onProblem(input);
      return succeed(undefined);
    },
    trouble: async (input: WorkerTrouble): Answer<undefined> => {
      onTrouble(input);
      return succeed(undefined);
    },
    loading: async (input: LoadingProgress): Answer<undefined> => {
      onLoading(input);
      return succeed(undefined);
    },
    /** The maker has no model. It asks the finder, and the page passes it on. */
    findPage: (input: DetectInput, context: StageContext): Answer<Detection> =>
      findPage(input, context),
    detect: (input: DetectInput, context: StageContext): Answer<Detection> => {
      const { detect } = stages;
      return run(
        'detect',
        'detection-failed',
        detect && (() => detect(input, context)),
      );
    },
    score: (input: ScoreInput, context: StageContext): Answer<FrameScore> => {
      const { score } = stages;
      return run(
        'score',
        'capture-failed',
        score && (() => score(input, context)),
      );
    },
    rectify: (
      input: RectifyInput,
      context: StageContext,
    ): Answer<RectifiedPage> => {
      const { rectify } = stages;
      return run(
        'rectify',
        'capture-failed',
        rectify && (() => rectify(input, context)),
      );
    },
    enhance: (input: EnhanceInput, context: StageContext): Answer<Frame> => {
      const { enhance } = stages;
      return run(
        'enhance',
        'capture-failed',
        enhance && (() => enhance(input, context)),
      );
    },
    align: (
      input: {
        readonly referenceId: number;
        /** Only the first time. */
        readonly reference?: Frame;
        readonly frames: readonly Frame[];
        readonly quad?: Quad;
        readonly quads?: readonly (Quad | undefined)[];
      },
      context: StageContext,
    ): Answer<readonly Alignment[]> => {
      const { align } = stages;
      if (input.reference) {
        releaseReference();
        reference = {
          id: input.referenceId,
          frame: moveFrame(input.reference),
        };
      }
      const known = reference;
      if (known?.id !== input.referenceId) {
        return Promise.resolve(
          fail('capture-failed', 'the reference is no longer here'),
        );
      }
      return run(
        'align',
        'capture-failed',
        align &&
          (() =>
            align(
              {
                reference: known.frame,
                frames: input.frames,
                ...(input.quad && { quad: input.quad }),
                ...(input.quads && { quads: input.quads }),
              },
              context,
            )),
      );
    },
    releaseReference: async (
      input: Record<string, never>,
    ): Answer<undefined> => {
      void input;
      releaseReference();
      return succeed(undefined);
    },
    openStack: async (
      input: FuseInput & { readonly frameId: number },
      context: StageContext,
    ): Answer<number> => {
      const { fuse } = stages;
      const { frameId, quad } = input;
      const first = moveFrame(input.reference);
      const opened = await run(
        'fuse',
        'capture-failed',
        fuse &&
          (() => fuse({ reference: first, ...(quad && { quad }) }, context)),
      );
      if (!opened.success) {
        first.close();
        return opened;
      }
      const id = nextStackId++;
      stacks.set(id, {
        stack: opened.value,
        frames: new Map([[frameId, first]]),
      });
      // Nobody would close it: the worker hears only about the abort.
      if (context.signal.aborted) {
        closeStack(id);
      }
      return succeed(id);
    },
    addToStack: async (
      input: {
        readonly stackId: number;
        readonly frame: Frame;
        readonly frameId: number;
        readonly referenceToFrame: Homography;
        readonly earlier: readonly {
          readonly frameId: number;
          readonly referenceToFrame: Homography;
        }[];
      },
      context: StageContext,
    ): Answer<StackReading> => {
      const open = stacks.get(input.stackId);
      if (!open) {
        return missing();
      }
      const { stack, frames } = open;
      const frame = moveFrame(input.frame);
      const wanted = new Set(input.earlier.map(({ frameId }) => frameId));
      frames.forEach((old, id) => {
        if (!wanted.has(id)) {
          old.close();
          frames.delete(id);
        }
      });
      const earlier = input.earlier.flatMap(
        ({ frameId, referenceToFrame }): readonly AlignedFrame[] => {
          const known = frames.get(frameId);
          return known ? [{ frame: known, referenceToFrame }] : [];
        },
      );
      frames.set(input.frameId, frame);
      return run('fuse', 'capture-failed', () =>
        stack.add(
          { frame, referenceToFrame: input.referenceToFrame, earlier },
          context,
        ),
      );
    },
    readStack: async (
      { stackId }: { readonly stackId: number },
      context: StageContext,
    ): Answer<Frame> => {
      const open = stacks.get(stackId);
      return open
        ? run('fuse', 'capture-failed', () => open.stack.read(context))
        : missing();
    },
    closeStack: async ({
      stackId,
    }: {
      readonly stackId: number;
    }): Answer<undefined> => {
      closeStack(stackId);
      return succeed(undefined);
    },
  };

  return {
    handlers,
    /** Closes everything that is kept for the worker. */
    dispose: (): void => {
      releaseReference();
      [...stacks.keys()].forEach(closeStack);
    },
  };
};

export type PageOperations = ReturnType<
  typeof createPageOperations
>['handlers'];
