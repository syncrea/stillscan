import { createScanner, type Scanner } from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';

declare const scanner: Scanner;

// #region origin
const captured = await scanner.capture();

if (captured.success && captured.value.source.type === 'camera') {
  const { capture } = captured.value.source;
  if (capture.strategy === 'stacked') {
    console.log(`${capture.frameCount} frames, noise ${capture.noise}`);
  } else {
    console.log(`The sharpest frame, because: ${capture.reason}`);
  }
}
// #endregion

// #region settings
const quickScanner = createScanner({
  model: docaligner(),
  capture: { noisyTimeLimit: 500 },
});

const singleFrameScanner = createScanner({
  model: docaligner(),
  capture: { strategy: 'sharpest' },
});
// #endregion

// #region auto
scanner.setAutoCapture(false);
// #endregion

export { quickScanner, singleFrameScanner };
