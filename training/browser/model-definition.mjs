/**
 * Our own page detector as the SDK's `ModelDefinition`. A test of the format
 * only: the model is not published, and nothing in packages/ uses this file.
 *
 * @param {string} url - Where the ONNX file is served.
 * @returns {import('../../packages/core/src/model').ModelDefinition}
 */
export const pageDetector = (url) => ({
  name: 'stillscan-page-detector',
  version: '0.0.0',
  format: 'onnx',
  url,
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
