import type { ModelDefinition } from '@stillscan/core';

/** Makes the model's URL absolute. Call it on the page: a worker made from a blob has no address of its own. */
export const resolveModelUrl = (
  model: ModelDefinition,
  baseUrl: string,
): ModelDefinition => ({ ...model, url: new URL(model.url, baseUrl).href });
