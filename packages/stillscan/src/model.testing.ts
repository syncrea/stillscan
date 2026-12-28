/// <reference types="vite/client" />
/** Test helper: the model and the WASM file from the dev server, like an app would host them. */
import type { ModelDefinition } from '@stillscan/core';
import wasmFile from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

export const wasmUrl = new URL(wasmFile, location.href).href;

/** The model package sits on top of this one, so it must not be imported, only fetched. */
export const loadModel = async (): Promise<ModelDefinition> => {
  const url = new URL('../../model-docaligner/src/index.ts', import.meta.url)
    .href;
  const { docaligner } = (await import(/* @vite-ignore */ url)) as {
    readonly docaligner: () => ModelDefinition;
  };
  return docaligner();
};
