import { createScanner, type Scanner } from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';

declare const scanner: Scanner;
declare const video: HTMLVideoElement;
declare const deviceId: string;
declare const show: (text: string) => void;
declare const showTorchButton: () => void;

// #region start
const started = await scanner.start(video);

if (started.success) {
  const { width, height } = started.value.size;
  console.log(`The camera gives ${width} x ${height}`);
} else if (started.error.code === 'resolution-too-low') {
  const { width, height } = started.error.granted;
  show(`This camera only gives ${width} x ${height} pixels.`);
}
// #endregion

// #region minimum
const lenientScanner = createScanner({
  model: pageDetector(),
  camera: { minShortSide: 720 },
});
// #endregion

// #region exposure
const steadierScanner = createScanner({
  model: pageDetector(),
  camera: { maxExposureTime: 10 },
});
// #endregion

// #region switch
const cameras = await scanner.listCameras();
// Show the labels, let the person choose, then:
await scanner.start(video, { deviceId });
// #endregion

// #region torch
if (scanner.hasTorch) {
  showTorchButton();
}
await scanner.setTorch(true);
// #endregion

export { cameras, lenientScanner, steadierScanner };
