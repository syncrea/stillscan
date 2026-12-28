// #region definition
import { createScanner, type ModelDefinition } from '@syncrea/stillscan';

const model: ModelDefinition = {
  name: 'our-page-model',
  version: '1.0.0',
  format: 'onnx',
  url: '/scanner/our-page-model.onnx',
  byteSize: 1_840_000, // so that the progress of loading can be shown
  licence: { spdx: 'MIT' },
  input: {
    width: 256,
    height: 256,
    layout: 'nchw',
    channelOrder: 'rgb',
    dataType: 'float32',
    resize: 'letterbox',
    scale: 1 / 255,
  },
  output: { type: 'corner-heatmaps', threshold: 0.3 },
};

const scanner = createScanner({ model });
// #endregion

// #region presence
const presence: ModelDefinition['presence'] = {
  name: 'has_page',
  threshold: 0.5,
};
// #endregion

export { presence, scanner };
