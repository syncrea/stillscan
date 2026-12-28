import {
  copyUpright,
  isTurned,
  succeed,
  type Frame,
  type FrameStack,
  type Result,
  type Stages,
} from '@stillscan/core';
import type { WorkerClient } from '@stillscan/runtime';
import type { PageOperations } from '../page-operations';

/**
 * The input for a stage of the app that gets a live frame. The app knows
 * nothing of pictures that lie on their side, so it gets an upright copy.
 */
const forApp = async <T extends { readonly frame: Frame }>(
  input: T,
  signal: AbortSignal,
): Promise<
  [T, { readonly signal: AbortSignal; readonly keepFrames: boolean }]
> =>
  isTurned(input.frame)
    ? [
        { ...input, frame: await copyUpright(input.frame) },
        { signal, keepFrames: false },
      ]
    : [input, { signal, keepFrames: true }];

export type StageName = keyof Stages;

/** Stages that an app replaced, as the worker sees them. */
export interface RemoteStages {
  readonly stages: Partial<Stages>;
  /** Lets go of the copies that the page keeps for a collection of frames. */
  readonly release: () => void;
}

/**
 * Stands in for the stages that run on the page. Each call sends copies of the
 * frames, because the worker goes on using its own. A frame that is needed
 * again and again (the reference, the frames of a stack) is sent once and
 * named by a number afterwards.
 *
 * The page answers with the same codes as the stage it runs, plus
 * `worker-failed` for a broken connection, which the callers treat alike.
 */
export const createRemoteStages = (
  page: WorkerClient<PageOperations>,
  replaced: readonly StageName[],
): RemoteStages => {
  const ids = new WeakMap<Frame, number>();
  let nextId = 1;
  let sentReference: number | undefined;
  const idOf = (frame: Frame): number => {
    const id = ids.get(frame) ?? nextId++;
    ids.set(frame, id);
    return id;
  };
  const keepFrames = true;

  const align: Stages['align'] = async (
    { reference, frames, quad, quads },
    { signal },
  ) => {
    const referenceId = idOf(reference);
    const isKnown = sentReference === referenceId;
    sentReference = referenceId;
    return (await page.call(
      'align',
      {
        referenceId,
        frames,
        ...(!isKnown && { reference }),
        ...(quad && { quad }),
        ...(quads && { quads }),
      },
      { signal, keepFrames },
    )) as Awaited<ReturnType<Stages['align']>>;
  };

  const fuse: Stages['fuse'] = async (input, { signal }) => {
    const opened = await page.call(
      'openStack',
      { ...input, frameId: idOf(input.reference) },
      { signal, keepFrames },
    );
    if (!opened.success) {
      return opened as Result<never, 'capture-failed'>;
    }
    const stackId = opened.value;
    const stack: FrameStack = {
      add: async ({ frame, referenceToFrame, earlier }, context) =>
        (await page.call(
          'addToStack',
          {
            stackId,
            frame,
            frameId: idOf(frame),
            referenceToFrame,
            earlier: earlier.map((entry) => ({
              frameId: idOf(entry.frame),
              referenceToFrame: entry.referenceToFrame,
            })),
          },
          { signal: context.signal, keepFrames },
        )) as Awaited<ReturnType<FrameStack['add']>>,
      read: async (context) =>
        (await page.call(
          'readStack',
          { stackId },
          { signal: context.signal },
        )) as Awaited<ReturnType<FrameStack['read']>>,
      close: () => void page.call('closeStack', { stackId }),
    };
    return succeed(stack);
  };

  const all: Stages = {
    detect: async (input, { signal }) =>
      (await page.call('detect', ...(await forApp(input, signal)))) as Awaited<
        ReturnType<Stages['detect']>
      >,
    score: async (input, { signal }) =>
      (await page.call('score', ...(await forApp(input, signal)))) as Awaited<
        ReturnType<Stages['score']>
      >,
    align,
    fuse,
    rectify: (input, { signal }) =>
      page.call('rectify', input, { signal, keepFrames }) as ReturnType<
        Stages['rectify']
      >,
    enhance: (input, { signal }) =>
      page.call('enhance', input, { signal, keepFrames }) as ReturnType<
        Stages['enhance']
      >,
  };
  return {
    stages: Object.fromEntries(replaced.map((name) => [name, all[name]])),
    release: () => {
      if (sentReference !== undefined) {
        sentReference = undefined;
        void page.call('releaseReference', {});
      }
    },
  };
};
