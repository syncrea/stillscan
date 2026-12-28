import {
  fail,
  succeed,
  type CodedError,
  type Failure,
  type Result,
} from '@stillscan/core';
import {
  closeFramesIn,
  post,
  unpack,
  type Endpoint,
  type FromWorker,
  type Operations,
} from './protocol';

export interface CallOptions {
  readonly signal?: AbortSignal;
  /** Sends copies of the frames and leaves the originals with the caller. By default frames move and count as closed here. */
  readonly keepFrames?: boolean;
}

type InputOf<TOperation> = TOperation extends (
  input: infer TInput,
  ...rest: never[]
) => unknown
  ? TInput
  : never;

type OutputOf<TOperation> = TOperation extends (
  ...args: never[]
) => Promise<infer TOutput>
  ? TOutput
  : never;

/** The page's side of the worker. */
export interface WorkerClient<TOperations extends Operations> {
  /**
   * Runs an operation in the worker. Aborting answers `aborted` at once, and
   * frames that still arrive later are closed. Rejects only when the
   * operation threw, which is a bug.
   */
  readonly call: <TName extends keyof TOperations & string>(
    name: TName,
    input: InputOf<TOperations[TName]>,
    options?: CallOptions,
  ) => Promise<
    | OutputOf<TOperations[TName]>
    | Failure<CodedError<'aborted' | 'worker-failed'>>
  >;
  /** Ends the worker. Open calls answer `aborted`. */
  readonly close: () => void;
}

interface OpenCall {
  readonly settle: (output: unknown) => void;
  readonly reject: (error: Error) => void;
}

export interface Connection<TOperations extends Operations> {
  readonly client: WorkerClient<TOperations>;
  /** Settles when the worker is up, or `false` when it broke before. */
  readonly isReady: Promise<boolean>;
  /** Answers every open and later call with `worker-failed`. */
  readonly markBroken: (detail: string) => void;
}

/** Speaks the protocol over any endpoint. `startWorker` is what an app side uses. */
export const connect = <TOperations extends Operations>(
  endpoint: Endpoint,
  onClose: () => void,
): Connection<TOperations> => {
  const open = new Map<number, OpenCall>();
  let nextId = 0;
  let ended: Failure<CodedError<'aborted' | 'worker-failed'>> | undefined;
  let markReady: (isReady: boolean) => void;
  const isReady = new Promise<boolean>((resolve) => {
    markReady = resolve;
  });

  const end = (reason: NonNullable<typeof ended>): void => {
    if (ended) {
      return;
    }
    ended = reason;
    markReady(false);
    open.forEach(({ settle }) => settle(reason));
    open.clear();
    onClose();
  };

  endpoint.addEventListener('message', ({ data }) => {
    const message = unpack(data) as FromWorker;
    if (message.type === 'ready') {
      markReady(true);
      return;
    }
    const call = open.get(message.id);
    open.delete(message.id);
    if (!call) {
      // Aborted in the meantime: nobody is waiting for these frames.
      closeFramesIn(message);
    } else if (message.type === 'done') {
      call.settle(message.output);
    } else {
      call.reject(new Error(`stillscan worker: ${message.message}`));
    }
  });

  const send = (
    name: string,
    input: unknown,
    { signal, keepFrames = false }: CallOptions,
  ): Promise<unknown> => {
    const refusal = ended ?? (signal?.aborted ? fail('aborted') : undefined);
    if (refusal) {
      if (!keepFrames) {
        closeFramesIn(input);
      }
      return Promise.resolve(refusal);
    }
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        open.delete(id);
        post(endpoint, { type: 'abort', id }, 'move');
        resolve(fail('aborted'));
      };
      const done = (): void => signal?.removeEventListener('abort', onAbort);
      open.set(id, {
        settle: (output) => {
          done();
          resolve(output);
        },
        reject: (error) => {
          done();
          reject(error);
        },
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        post(
          endpoint,
          { type: 'call', id, name, input },
          keepFrames ? 'copy' : 'move',
        );
      } catch (error) {
        // The input holds something that cannot be sent.
        done();
        open.delete(id);
        reject(error);
      }
    });
  };

  return {
    client: {
      call: (name, input, options = {}) =>
        send(name, input, options) as ReturnType<
          WorkerClient<TOperations>['call']
        > as never,
      close: () => end(fail('aborted', 'the worker was closed')),
    },
    isReady,
    markBroken: (detail) => end(fail('worker-failed', detail)),
  };
};

export type WorkerOptions =
  | {
      /** The bundled worker as text, from an `?inline-worker` import. */
      readonly source: string;
      readonly workerUrl?: string | URL;
    }
  | { readonly source?: string; readonly workerUrl: string | URL };

/**
 * Starts a worker and waits until it answers. `workerUrl` wins over `source`,
 * for apps whose content security policy forbids `blob:` workers.
 */
export const startWorker = async <TOperations extends Operations>({
  source,
  workerUrl,
}: WorkerOptions): Promise<
  Result<WorkerClient<TOperations>, 'worker-failed'>
> => {
  const blobUrl =
    workerUrl === undefined && source !== undefined
      ? URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
      : undefined;
  try {
    const worker = new Worker(blobUrl ?? String(workerUrl), {
      type: 'module',
      name: 'stillscan',
    });
    const { client, isReady, markBroken } = connect<TOperations>(worker, () =>
      worker.terminate(),
    );
    let detail = 'the worker file could not be loaded';
    worker.addEventListener('error', (event) => {
      // Loading errors carry no message.
      detail = event.message || detail;
      markBroken(detail);
    });
    worker.addEventListener('messageerror', () =>
      markBroken('a message could not be read'),
    );
    return (await isReady) ? succeed(client) : fail('worker-failed', detail);
  } catch (error) {
    // Some browsers throw at once when a policy forbids the worker.
    return fail(
      'worker-failed',
      error instanceof Error ? error.message : String(error),
    );
  } finally {
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
    }
  }
};
