/** Runs heavy work in one worker: typed calls, frame transfer, cancellation and newest-frame-wins. */
export {
  connect,
  startWorker,
  type CallOptions,
  type Connection,
  type WorkerClient,
  type WorkerOptions,
} from './client';
export * from './newest-first';
export { closeFramesIn } from './protocol';
export type { Endpoint, Operation, Operations } from './protocol';
export * from './serve';
