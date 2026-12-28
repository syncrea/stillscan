import type { ModelDefinition } from '@syncrea/stillscan';

/** Where the model is. */
export interface PageDetectorOptions {
  /**
   * Where your app hosts `page-detector-256-fp16.onnx`, absolute or relative
   * to the page. Leave it out when your bundler copies the file on its own.
   */
  readonly url?: string | URL;
}

/**
 * stillscan's own page detection model. Pass the result as `model` to the
 * scanner. Calling it loads nothing yet.
 *
 * The weights are under MIT, like the code. The package's README says what
 * the model was trained on and where it is weak.
 */
export const pageDetector = ({
  url,
}: PageDetectorOptions = {}): ModelDefinition => ({
  name: 'stillscan-page-detector',
  version: '0.0.0',
  format: 'onnx',
  // Bundlers recognise exactly this form and copy the file.
  url: String(url ?? new URL('./page-detector-256-fp16.onnx', import.meta.url)),
  byteSize: 2_396_190,
  licence: {
    spdx: 'MIT',
    notice: 'Page detection model trained by the stillscan project.',
  },
  input: {
    name: 'image',
    width: 256,
    height: 256,
    layout: 'nchw',
    channelOrder: 'rgb',
    dataType: 'float32',
    resize: 'stretch',
    scale: 1 / 255,
  },
  output: { type: 'corner-heatmaps', name: 'heatmaps', threshold: 0.3 },
  presence: { name: 'page', threshold: 0.5 },
});
