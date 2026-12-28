/** The page detector, for the worker: it brings the ONNX Runtime along. */
export {
  createDetector,
  type Detector,
  type DetectorOptions,
  type LoadTimings,
} from './detector';
export type { Download } from './onnx-runtime';
export { refineQuad } from './refine';
