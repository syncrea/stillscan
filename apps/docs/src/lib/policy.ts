/**
 * For pages that promise to talk to no other host: the browser itself makes
 * sure of it. Blob and data addresses are the worker, the pictures and small
 * icons.
 */
export const LOCAL_ONLY_POLICY =
  "default-src 'self' blob: data: 'unsafe-inline' 'wasm-unsafe-eval'; form-action 'none'";
