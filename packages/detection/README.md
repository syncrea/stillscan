# @stillscan/detection (internal)

Finds the page in a frame with a pluggable model and follows its corners.

- `@stillscan/detection/worker` has `createDetector({ model, wasmUrl })`. It
  loads a `ModelDefinition` with ONNX Runtime Web and returns the `detect`
  stage and `dispose`. Use it in the worker only: it brings the runtime along.
- `@stillscan/detection` is for the page: `resolveModelUrl` makes the model's
  URL absolute before it goes to the worker, and `trackCorners` and
  `cornersAt` smooth the outline between detections.

```ts
// For every detection
track = trackCorners(track, detection, performance.now());
// For every picture on screen
const outline = track && cornersAt(track, performance.now());
```

## Files the app has to host

Nothing is requested except the model's URL and `wasmUrl`. The WASM file is
`onnxruntime-web/ort-wasm-simd-threaded.wasm` (14.8 MB, 3.8 MB with gzip) and
has to come from exactly the version in this package's `package.json`.

## Accuracy

`pnpm nx test-browser detection` runs our own model and DocAligner on simulated
scenes and prints the results. `VITE_SCENES=400` makes the run longer. On 400 scenes
with a page and 100 or more without, in Chromium:

| Model                        | IoU above 0.9 | Median IoU | False finds |
| ---------------------------- | ------------- | ---------- | ----------- |
| Our own model                | 100 %         | 0.993      | 0 of 134    |
| DocAligner, float16 weights  | 98.75 %       | 0.982      | 1 of 100    |
| DocAligner, float32 original | 98.75 %       | 0.982      | 1 of 100    |

Simulated scenes are easier than real ones, see `packages/testing`.
