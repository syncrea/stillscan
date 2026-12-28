/** Runs heavy work in one worker: typed calls, frame transfer, cancellation and newest-frame-wins. */
export {
  startWorker,
  type CallOptions,
  type WorkerClient,
  type WorkerOptions,
} from './client';
export * from './newest-first';
export type { Endpoint, Operation, Operations } from './protocol';
export * from './serve';
