import { createScanner } from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';

// #region urls
const scanner = createScanner({
  model: docaligner({ url: '/scanner/lcnet100-256-fp16.onnx' }),
  wasmUrl: '/scanner/ort-wasm-simd-threaded.wasm',
});
// #endregion

// #region worker
const strictScanner = createScanner({
  model: docaligner({ url: '/scanner/lcnet100-256-fp16.onnx' }),
  wasmUrl: '/scanner/ort-wasm-simd-threaded.wasm',
  workerUrl: '/scanner/scanner.worker.js',
});
// #endregion

export { scanner, strictScanner };
