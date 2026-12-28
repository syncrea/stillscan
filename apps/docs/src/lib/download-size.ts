/** Measures at build time what the try-it page loads, so that no number on it can get old. */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

import { MODEL, SDK } from './api-reference';

export interface FileSize {
  readonly bytes: number;
  readonly compressedBytes: number;
}

const measure = async (specifier: string): Promise<FileSize> => {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const file = await readFile(require.resolve(specifier));
  const { byteLength } = await promisify(gzip)(file);
  return { bytes: file.byteLength, compressedBytes: byteLength };
};

/** The two large files of a scan. The scripts around them are small beside these. */
export const measureDownloads = async (): Promise<{
  readonly model: FileSize;
  readonly wasm: FileSize;
}> => {
  // Servers mostly send the model as it is. It would hardly get smaller.
  const [model, wasm] = await Promise.all([
    measure(`${MODEL}/page-detector-256-fp16.onnx`),
    measure(`${SDK}/ort-wasm-simd-threaded.wasm`),
  ]);
  return { model, wasm };
};
