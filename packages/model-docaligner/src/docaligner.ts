import type { ModelDefinition } from '@syncrea/stillscan';

/** Where the model is. */
export interface DocalignerOptions {
  /**
   * Where your app hosts `lcnet100-256-fp16.onnx`, absolute or relative to
   * the page. Leave it out when your bundler copies the file on its own.
   */
  readonly url?: string | URL;
}

/**
 * The page detection model LCNet100 from DocAligner 1.1.1. Pass the result as
 * `model` to the scanner. Calling it loads nothing yet.
 *
 * The weights are under Apache-2.0 and not of this project's making; the
 * package's README says what is known about their training data.
 */
export const docaligner = ({
  url,
}: DocalignerOptions = {}): ModelDefinition => ({
  name: 'docaligner-lcnet100',
  version: '1.1.1',
  format: 'onnx',
  // Bundlers recognise exactly this form and copy the file.
  url: String(url ?? new URL('./lcnet100-256-fp16.onnx', import.meta.url)),
  byteSize: 2_449_237,
  licence: {
    spdx: 'Apache-2.0',
    notice:
      'Page detection: DocAligner LCNet100 by DocsaidLab (https://github.com/DocsaidLab/DocAligner), Apache License 2.0. Changed: weights stored as float16.',
  },
  input: {
    name: 'img',
    width: 256,
    height: 256,
    layout: 'nchw',
    channelOrder: 'bgr',
    dataType: 'float32',
    resize: 'stretch',
    scale: 1 / 255,
  },
  output: { type: 'corner-heatmaps', name: 'heatmap', threshold: 0.3 },
});
