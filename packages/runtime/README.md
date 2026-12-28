# @stillscan/runtime (internal)

Runs heavy work in one worker, so the page stays responsive.

## The three parts

- `serveOperations(handlers)` runs **in the worker**. A handler has the same
  shape as a stage: input and `{ signal }` in, a `Result` out. Frames in the
  input are borrowed and closed when the handler is done. To keep one, for
  example in a burst buffer, take it over with `moveFrame(frame)`.
- `startWorker<typeof handlers>({ source })` runs **on the page** and returns a
  client. `client.call('detect', { frame }, { signal })` moves the frames to
  the worker; pass `keepFrames: true` to send copies and stay the owner.
- `createNewestFirst({ run, onResult, onError })` feeds live frames to a slow
  step: it runs one at a time, keeps only the newest waiting frame and closes
  the ones it skips.

A `MessagePort` inside an input moves along. With one, the worker can call the
page: the page answers with `serveOperations(handlers, port)` and the worker
talks to it with `connect(port)`. Call `port.start()` on both sides.

## Building a worker

The default worker is inlined as text, so it works with any bundler of the
app. Import it with the suffix `?inline-worker`:

```ts
/// <reference types="@stillscan/runtime/inline-worker" />
import source from './scanner.worker.ts?inline-worker';

const client = await startWorker<Operations>({ source });
```

The suffix is handled by `inlineWorker()` from
`@stillscan/runtime/inline-worker-plugin`. Add it to `plugins` in
`tsdown.config.ts`. The shared settings of the browser tests have it already.

An app whose content security policy forbids `blob:` workers hosts the worker
file itself and passes `workerUrl`. The published SDK therefore has to ship the
same entry as a file of its own as well.

Relative URLs do not work inside the inlined worker, because its own address
is a `blob:`. Resolve model and WASM URLs on the page before sending them.
