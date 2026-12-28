/// <reference types="vite/client" />
/** Test helper: the model and the WASM file from the dev server, like an app would host them. */
import type { ModelDefinition } from '@stillscan/core';
import wasmFile from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

export const wasmUrl = new URL(wasmFile, location.href).href;

/** The model packages sit on top of this one, so they must not be imported, only fetched. */
const MODELS = {
  own: {
    source: new URL('../../model/src/index.ts', import.meta.url),
    make: 'pageDetector',
  },
  docaligner: {
    source: new URL('../../model-docaligner/src/index.ts', import.meta.url),
    make: 'docaligner',
  },
} as const;

/** Our own model, unless a test needs the other one. */
export const loadModel = async (
  name: keyof typeof MODELS = 'own',
): Promise<ModelDefinition> => {
  const { source, make } = MODELS[name];
  const made = (await import(/* @vite-ignore */ source.href)) as Readonly<
    Record<string, () => ModelDefinition>
  >;
  return made[make]();
};
