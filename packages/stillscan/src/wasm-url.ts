/**
 * The ONNX Runtime's WASM file, which the build puts next to the SDK. Bundlers
 * recognise exactly this form and copy the file.
 */
export const defaultWasmUrl = (): string =>
  new URL('./ort-wasm-simd-threaded.wasm', import.meta.url).href;
