import { createScanner } from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';

// #region urls
const scanner = createScanner({
  model: pageDetector({ url: '/scanner/page-detector-256-fp16.onnx' }),
  wasmUrl: '/scanner/ort-wasm-simd-threaded.wasm',
});
// #endregion

// #region worker
const strictScanner = createScanner({
  model: pageDetector({ url: '/scanner/page-detector-256-fp16.onnx' }),
  wasmUrl: '/scanner/ort-wasm-simd-threaded.wasm',
  workerUrl: '/scanner/scanner.worker.js',
});
// #endregion

export { scanner, strictScanner };
