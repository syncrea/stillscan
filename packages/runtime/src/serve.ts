import { fail, type ErrorCode, type Result } from '@stillscan/core';
import {
  closeFramesIn,
  post,
  unpack,
  type Endpoint,
  type Operation,
  type Operations,
  type ToWorker,
} from './protocol';

/**
 * Answers calls inside the worker. Calls run as they arrive, also side by
 * side; whoever calls decides about the order.
 *
 * Frames in a handler's input are borrowed: they are closed when the handler
 * is done, unless it took them over with `moveFrame`. Frames in its output
 * move to the page.
 */
export const serveOperations = (
  handlers: Operations,
  // In a worker the global scope is the endpoint. The DOM types only know the page's.
  endpoint: Endpoint = globalThis as unknown as Endpoint,
): void => {
  const running = new Map<number, AbortController>();

  const answer = async (
    id: number,
    name: string,
    input: unknown,
  ): Promise<void> => {
    const controller = new AbortController();
    running.set(id, controller);
    let output: Result<unknown, ErrorCode> | undefined;
    try {
      const handler = Object.hasOwn(handlers, name)
        ? (handlers[name] as Operation<unknown>)
        : undefined;
      if (!handler) {
        throw new Error(`stillscan: the worker cannot do "${name}"`);
      }
      output = await handler(input, { signal: controller.signal });
      if (controller.signal.aborted) {
        closeFramesIn(output);
        output = fail('aborted');
      }
      post(endpoint, { type: 'done', id, output }, 'move');
    } catch (error) {
      closeFramesIn(output);
      const message =
        error instanceof Error ? (error.stack ?? error.message) : String(error);
      post(endpoint, { type: 'threw', id, message }, 'move');
    } finally {
      running.delete(id);
      closeFramesIn(input);
    }
  };

  endpoint.addEventListener('message', ({ data }) => {
    const message = unpack(data) as ToWorker;
    if (message.type === 'call') {
      void answer(message.id, message.name, message.input);
    } else if (message.type === 'abort') {
      running.get(message.id)?.abort();
    }
  });
  post(endpoint, { type: 'ready' }, 'move');
};
