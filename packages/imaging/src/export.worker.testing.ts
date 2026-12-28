/** Test helper: exports a picture inside a worker and posts the type of the file. */
import { createFrame } from '@stillscan/core';
import { createGraphicsProvider } from '@stillscan/graphics';
import { createExporter } from './export';

const write = async (): Promise<string> => {
  const result = await createExporter(createGraphicsProvider())(
    createFrame({
      type: 'pixels',
      pixels: {
        format: 'rgba8',
        width: 8,
        height: 8,
        data: new Uint8ClampedArray(256).fill(255),
      },
    }),
    { format: 'jpeg' },
    { signal: new AbortController().signal },
  );
  return result.success ? result.value.type : result.error.code;
};

void write().then((type) => postMessage(type));
